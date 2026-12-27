# Browser test media

`clip.mp4` is a synthetic test pattern of four seconds without audio, made for this repository:

```sh
ffmpeg -f lavfi -i "testsrc2=size=540x960:rate=30:duration=4" \
  -c:v libx264 -preset veryslow -crf 34 -pix_fmt yuv420p -g 30 -an \
  -movflags +faststart -map_metadata -1 clip.mp4
```
