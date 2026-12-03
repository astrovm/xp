#!/bin/sh
# SPDX-License-Identifier: MIT
set -eu

: "${WASI_SYSROOT:?Set WASI_SYSROOT to a WASI SDK sysroot}"
clang=${CLANG:-clang-21}
ar=${LLVM_AR:-llvm-ar-21}
ranlib=${LLVM_RANLIB:-llvm-ranlib-21}
nm=${LLVM_NM:-llvm-nm-21}
for tool in "$clang" "$ar" "$ranlib" "$nm" make shasum tar; do
    command -v "$tool" >/dev/null || { echo "Missing tool: $tool" >&2; exit 1; }
done

vendor=$(cd "$(dirname "$0")" && pwd)
archive="$vendor/ffmpeg-9.1.tar.xz"
checksum=$(shasum -a 256 "$archive")
case "$checksum" in
    "1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433  "*) ;;
    *) echo "FFmpeg source checksum did not match" >&2; exit 1 ;;
esac

headers=$("$clang" -print-resource-dir)/include
resource=${WASI_RESOURCE_DIR:-$("$clang" -print-resource-dir)}
scratch=$(mktemp -d "${TMPDIR:-/tmp}/avi-preview.XXXXXXXX")
trap 'rm -rf "$scratch"' EXIT
tar -xJf "$archive" -C "$scratch"
source="$scratch/ffmpeg-9.1"
mkdir "$scratch/build"
cd "$scratch/build"

"$source/configure" \
    --cc="$clang --target=wasm32-wasi --sysroot=$WASI_SYSROOT -resource-dir=$resource -isystem $headers" \
    --ar="$ar" --ranlib="$ranlib" --nm="$nm" \
    --arch=wasm32 --target-os=none --enable-cross-compile \
    --disable-asm --disable-autodetect --disable-iconv --disable-network \
    --disable-programs --disable-doc --disable-avdevice --disable-avfilter \
    --disable-swresample --disable-swscale --disable-pthreads --disable-w32threads \
    --disable-os2threads --disable-everything --enable-decoder=msmpeg4v2 \
    --enable-demuxer=avi --enable-small --disable-debug \
    --extra-cflags="-Oz -fno-ident -D_WASI_EMULATED_PROCESS_CLOCKS -ffile-prefix-map=$source=ffmpeg"
make -j "${JOBS:-3}" libavformat/libavformat.a libavcodec/libavcodec.a libavutil/libavutil.a

"$clang" --target=wasm32-wasi --sysroot="$WASI_SYSROOT" -resource-dir="$resource" \
    -isystem "$headers" -Oz -mexec-model=reactor -I. -I"$source" \
    "$vendor/avi-preview.c" -Llibavformat -Llibavcodec -Llibavutil \
    -lavformat -lavcodec -lavutil -lwasi-emulated-process-clocks \
    -Wl,--strip-all -Wl,--max-memory=67108864 \
    -Wl,--export=preview_alloc -Wl,--export=preview_decode \
    -Wl,--export=preview_get_width -Wl,--export=preview_get_height \
    -o avi-preview.wasm
cp avi-preview.wasm "$vendor/avi-preview.wasm"
chmod 644 "$vendor/avi-preview.wasm"
