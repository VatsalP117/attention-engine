# Attention: concept launch film

33 seconds, 1080p60. Made with Bloodshot (github.com/anomalyco/bloodshot, commit 4067cc9).

- `attention.blood`: the film. Copy, timing, colours and cameras are all here.
- `make_assets.py`: 3D letter outlines and card textures. Change card text here.
- `make_sound.py`: the score and effects, synthesised at 120 BPM.
- `fonts/`: Funnel Display and Geist Mono, both under the SIL Open Font License.

## Render it again

From a Bloodshot checkout after `./scripts/bloodshot setup` (SRC is this folder):

    uv run --with fonttools --with shapely --with uharfbuzz --with pillow python SRC/make_assets.py assets/launch
    uv run --with numpy --with scipy python SRC/make_sound.py assets/launch/sound.wav
    cp SRC/attention.blood src/examples/flagship/
    ./scripts/bloodshot build attention
    BLOODSHOT_DENOISE=oidn BLOODSHOT_DENOISE_QUALITY=balanced ./target/attention -o film.mp4 --crf 14 --no-verify

`--no-verify` is needed because the contrast check does not see the 3D background and rejects black captions on white.
Run one render at a time. Parallel renders share one GPU and are slower overall.
