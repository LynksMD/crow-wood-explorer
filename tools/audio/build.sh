#!/usr/bin/env bash
# Builds public/audio/* from the CC0 source packs listed in public/audio/CREDITS.md.
#
#   tools/audio/build.sh <sources-dir> [ffmpeg]
#
# <sources-dir> holds the unpacked downloads:
#   impact-sounds/Audio/*.ogg     Kenney "Impact Sounds"
#   rpg-audio/Audio/*.ogg         Kenney "RPG Audio"
#   interface-sounds/Audio/*.ogg  Kenney "Interface Sounds"
#   car/*.ogg                     OpenGameArt "Car sound effects pack (low quality)"
#   park_ambience_birds.wav       OpenGameArt "Park ambiences"
#   park_ambience_wind.wav        OpenGameArt "Park ambiences"
#   traffic.ogg                   OpenGameArt "High traffic road sounds" (gatve Varniu_2.ogg)
#   loop_0.wav                    OpenGameArt "Racing car engine sound loops"
#   street.ogg                    OpenGameArt "Busy but calm street" (music)
#
# Everything is MP3, which every browser decodes (Safari and iOS, and open-source Chromium and Linux
# Firefox, which have no AAC).
#
# Loops are written as [last PAD s of the loop][the loop][first PAD s of the loop]. The game
# loops between PAD and PAD + length (src/audio/assets.js), so the encoder's start-up delay
# (MP3 encoder delay, which some browsers trim and some keep) never lands in the loop and the seam
# stays silent-gap free. The loop body itself is cut with a crossfade from its own tail into its
# head, so its end runs straight into its start.
set -euo pipefail
SRC=${1:?usage: build.sh <sources-dir> [ffmpeg]}
FF=${2:-ffmpeg}
OUT="$(cd "$(dirname "$0")/../.." && pwd)/public/audio"
mkdir -p "$OUT"
calc() { awk "BEGIN { printf \"%.3f\", $1 }"; }
# ONLY=music-menu tools/audio/build.sh ...  rebuilds just the files whose names start with that
skip() { [ -n "${ONLY:-}" ] && [[ "$1" != "$ONLY"* ]]; }
ff() { "$FF" -hide_banner -loglevel error -y "$@"; }

# loop <in> <out> <start s> <length s> <crossfade s> <pad s> <bitrate> <channels> [extra filter]
loop() {
  local in=$1 out=$2 ss=$3 len=$4 xf=$5 pad=$6 br=$7 ch=$8 extra=${9:-anull}
  skip "$out" && return 0
  ff -i "$in" -filter_complex "\
[0:a]atrim=start=$ss:duration=$(calc "$len + $xf"),asetpts=PTS-STARTPTS,aformat=sample_rates=44100:channel_layouts=$([ "$ch" = 1 ] && echo mono || echo stereo),$extra,asplit=2[a][b];\
[a]atrim=start=$xf,asetpts=PTS-STARTPTS[x];[b]atrim=end=$xf,asetpts=PTS-STARTPTS[y];\
[x][y]acrossfade=d=$xf:c1=qsin:c2=qsin,asplit=3[b1][b2][b3];\
[b1]atrim=start=$(calc "$len - $pad"),asetpts=PTS-STARTPTS[pre];[b3]atrim=end=$pad,asetpts=PTS-STARTPTS[post];\
[pre][b2][post]concat=n=3:v=0:a=1[o]" -map "[o]" -ar 44100 -c:a libmp3lame -b:a "$br" "$OUT/$out"
}

# sprite <out> <slot s> <files...>: one clip per slot (trimmed, faded, padded), mono.
sprite() {
  local out=$1 slot=$2; shift 2
  skip "$out" && return 0
  local args=() graph="" i=0
  for f in "$@"; do
    args+=(-i "$f")
    graph+="[$i:a]aformat=sample_rates=44100:channel_layouts=mono,atrim=end=$(calc "$slot - 0.06"),afade=t=out:st=$(calc "$slot - 0.12"):d=0.06,adelay=50,apad=whole_dur=$slot[s$i];"
    i=$((i + 1))
  done
  for ((k = 0; k < i; k++)); do graph+="[s$k]"; done
  graph+="concat=n=$i:v=0:a=1,loudnorm=I=-20:TP=-2:LRA=7[o]"
  ff "${args[@]}" -filter_complex "$graph" -map "[o]" -ar 44100 -c:a libmp3lame -b:a 96k "$OUT/$out"
}

K=$SRC/impact-sounds/Audio
R=$SRC/rpg-audio/Audio
U=$SRC/interface-sounds/Audio

# Footsteps: 5 takes a surface, 0.5 s slots (src/audio/assets.js FOOTSTEPS)
sprite steps-grass.mp3 0.5 $K/footstep_grass_00{0..4}.ogg
sprite steps-hard.mp3 0.5 $K/footstep_concrete_00{0..4}.ogg
sprite steps-wood.mp3 0.5 $K/footstep_wood_00{0..4}.ogg
sprite steps-gravel.mp3 0.5 $R/footstep0{0..4}.ogg
sprite steps-soft.mp3 0.5 $K/footstep_snow_00{0..4}.ogg   # mud and earth in the woods
# Menu: click, select, back, confirm, switch
sprite ui.mp3 0.5 $U/click_001.ogg $U/select_001.ogg $U/back_001.ogg $U/confirmation_001.ogg $U/switch_002.ogg
# Car one-shots: start-up, turning off, door open, door close
sprite car.mp3 2.5 $SRC/car/Car_Engine_Start_Up.ogg $SRC/car/Car_Engine_Turning_Off.ogg $SRC/car/Car_Door_Open.ogg $SRC/car/Car_Door_Close.ogg

# Ambience beds, levelled to the same loudness; the mix is set in src/audio/Soundscape.js
loop $SRC/park_ambience_birds.wav amb-birds.mp3 40 45 3 0.25 72k 1 "highpass=f=180,loudnorm=I=-24:TP=-3:LRA=11"
loop $SRC/park_ambience_wind.wav amb-wind.mp3 20 40 3 0.25 64k 1 "loudnorm=I=-24:TP=-3:LRA=11"
loop $SRC/traffic.ogg amb-traffic.mp3 4 45 3 0.25 64k 1 "loudnorm=I=-24:TP=-3:LRA=11"
# Engine: the whole loop, no crossfade (it was cut to loop), short pads
loop $SRC/loop_0.wav engine.mp3 0 0.82 0.04 0.08 96k 1 "loudnorm=I=-18:TP=-2"
# Menu music
loop $SRC/street.ogg music-menu.mp3 0 115 4 0.5 112k 2 "loudnorm=I=-20:TP=-2:LRA=11"

ls -la "$OUT"
