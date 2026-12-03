// SPDX-License-Identifier: MIT
// A bounded, in-memory AVI thumbnail wrapper for FFmpeg.
#include <stdint.h>
#include <string.h>

#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/log.h>
#include <libavutil/mem.h>

enum {
    MAX_INPUT = 16 * 1024 * 1024,
    MAX_PIXELS = 2048 * 2048,
    MAX_PACKETS = 128,
    EDGE = 128,
};

static uint8_t png_rows[(1 + EDGE * 4) * EDGE];
static int preview_width;
static int preview_height;

struct Input {
    const uint8_t *next;
    int remaining;
};

static int read_input(void *opaque, uint8_t *output, int requested)
{
    struct Input *input = opaque;
    if (!input->remaining || requested <= 0)
        return AVERROR_EOF;
    int size = requested < input->remaining ? requested : input->remaining;
    memcpy(output, input->next, size);
    input->next += size;
    input->remaining -= size;
    return size;
}

static int valid_dimensions(int width, int height)
{
    return width > 0 && height > 0 &&
           width <= 4096 && height <= 4096 &&
           (int64_t)width * height <= MAX_PIXELS;
}

static uint8_t color_channel(int value)
{
    return value < 0 ? 0 : value > 255 ? 255 : value;
}

static int write_thumbnail(const AVFrame *frame)
{
    int width = frame->width;
    int height = frame->height;
    if (frame->format != AV_PIX_FMT_YUV420P ||
        !(frame->flags & AV_FRAME_FLAG_KEY) ||
        (frame->flags & AV_FRAME_FLAG_CORRUPT) || frame->decode_error_flags ||
        !valid_dimensions(width, height))
        return 0;

    int longest = width > height ? width : height;
    preview_width = longest > EDGE ? (width * EDGE + longest / 2) / longest : width;
    preview_height = longest > EDGE ? (height * EDGE + longest / 2) / longest : height;
    if (!preview_width)
        preview_width = 1;
    if (!preview_height)
        preview_height = 1;

    uint8_t *output = png_rows;
    for (int row = 0; row < preview_height; row++) {
        int y = (2 * row + 1) * height / (2 * preview_height);
        const uint8_t *luma = frame->data[0] + y * frame->linesize[0];
        const uint8_t *cb = frame->data[1] + y / 2 * frame->linesize[1];
        const uint8_t *cr = frame->data[2] + y / 2 * frame->linesize[2];
        *output++ = 0; // PNG filter type None.
        for (int col = 0; col < preview_width; col++) {
            int x = (2 * col + 1) * width / (2 * preview_width);
            // MP42 stores limited-range BT.601 YCbCr.
            int l = 298 * (luma[x] - 16);
            int u = cb[x / 2] - 128;
            int v = cr[x / 2] - 128;
            *output++ = color_channel((l + 409 * v + 128) >> 8);
            *output++ = color_channel((l - 100 * u - 208 * v + 128) >> 8);
            *output++ = color_channel((l + 516 * u + 128) >> 8);
            *output++ = 255;
        }
    }
    return 1;
}

void *preview_alloc(int size)
{
    return size > 0 && size <= MAX_INPUT ? av_malloc(size) : NULL;
}

const uint8_t *preview_decode(const uint8_t *data, int size)
{
    if (!data || size <= 0 || size > MAX_INPUT)
        return NULL;

    struct Input input = { data, size };
    AVFormatContext *format = avformat_alloc_context();
    AVCodecContext *codec = NULL;
    AVIOContext *io = NULL;
    AVPacket *packet = NULL;
    AVFrame *frame = NULL;
    int decoded = 0;

    av_log_set_level(AV_LOG_QUIET);
    if (!format)
        goto done;
    uint8_t *buffer = av_malloc(32768);
    if (!buffer)
        goto done;
    io = avio_alloc_context(buffer, 32768, 0, &input, read_input, NULL, NULL);
    if (!io) {
        av_free(buffer);
        goto done;
    }
    format->pb = io;
    format->flags |= AVFMT_FLAG_CUSTOM_IO | AVFMT_FLAG_IGNIDX |
                     AVFMT_FLAG_NOPARSE | AVFMT_FLAG_NOFILLIN;
    format->max_streams = 16;
    const AVInputFormat *avi = av_find_input_format("avi");
    if (!avi || avformat_open_input(&format, NULL, avi, NULL) < 0)
        goto done;

    // Only decode the primary video stream, never embedded cover art or audio.
    unsigned stream_index = 0;
    for (; stream_index < format->nb_streams; stream_index++) {
        const AVStream *stream = format->streams[stream_index];
        if (stream->codecpar->codec_type == AVMEDIA_TYPE_VIDEO &&
            !(stream->disposition & AV_DISPOSITION_ATTACHED_PIC))
            break;
    }
    if (stream_index == format->nb_streams)
        goto done;
    const AVCodecParameters *video = format->streams[stream_index]->codecpar;
    if (video->codec_id != AV_CODEC_ID_MSMPEG4V2 ||
        !valid_dimensions(video->width, video->height))
        goto done;

    const AVCodec *decoder = avcodec_find_decoder(AV_CODEC_ID_MSMPEG4V2);
    if (!decoder || !(codec = avcodec_alloc_context3(decoder)))
        goto done;
    if (avcodec_parameters_to_context(codec, video) < 0)
        goto done;
    codec->max_pixels = MAX_PIXELS;
    codec->skip_frame = AVDISCARD_NONKEY;
    codec->err_recognition = AV_EF_EXPLODE;
    if (avcodec_open2(codec, decoder, NULL) < 0)
        goto done;
    packet = av_packet_alloc();
    frame = av_frame_alloc();
    if (!packet || !frame)
        goto done;

    for (int i = 0; i < MAX_PACKETS && av_read_frame(format, packet) >= 0; i++) {
        if (packet->stream_index == (int)stream_index &&
            !(packet->flags & AV_PKT_FLAG_CORRUPT) &&
            avcodec_send_packet(codec, packet) == 0 &&
            avcodec_receive_frame(codec, frame) == 0 &&
            write_thumbnail(frame)) {
            decoded = 1;
            break;
        }
        av_packet_unref(packet);
    }

done:
    av_frame_free(&frame);
    av_packet_free(&packet);
    avcodec_free_context(&codec);
    avformat_close_input(&format);
    if (io) {
        av_freep(&io->buffer);
        avio_context_free(&io);
    }
    return decoded ? png_rows : NULL;
}

int preview_get_width(void) { return preview_width; }
int preview_get_height(void) { return preview_height; }
