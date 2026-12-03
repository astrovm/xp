# AVI thumbnail fixtures

The clips are synthetic and contain no audio or private data. FFmpeg 8.0.1
generated them with these commands.

```sh
ffmpeg -f lavfi -i color=c=red:s=180x110:r=5 -t 2 -c:v msmpeg4v2 -an mp42-red.avi
ffmpeg -f lavfi -i 'color=black:size=176x144:rate=5,drawbox=x=0:y=0:w=88:h=72:color=red:t=fill,drawbox=x=88:y=0:w=88:h=72:color=lime:t=fill,drawbox=x=0:y=72:w=88:h=72:color=blue:t=fill,drawbox=x=88:y=72:w=88:h=72:color=yellow:t=fill' -frames:v 1 -c:v msmpeg4v2 -an mp42-quadrants.avi
ffmpeg -f lavfi -i color=c=red:s=32x32:r=5 -frames:v 1 -c:v mpeg4 -an unsupported-mp4v.avi
```
