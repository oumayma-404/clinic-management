#!/usr/bin/env bash
# Fetches the speech model the `speech` worker reads (« Dictée de séance », features/seance-dictation) into
# deploy/speech/models/, and refuses it unless its SHA-256 is the one pinned below.
#
#   bash deploy/speech/fetch-model.sh                 # the default: Whisper small, q5_1 (~190 Mo)
#   bash deploy/speech/fetch-model.sh medium          # only with more than 2 cores — see the table
#
# The models are OpenAI's Whisper (MIT licence) converted for whisper.cpp, published on Hugging Face by its author.
# Free to use, nothing to sign up for, and nothing is sent anywhere: the file is downloaded once and read locally.
#
# ⚠️ The hash is the whole point of this script. A model is code-adjacent — it decides what text lands in a
# patient's record — so a file that changed upstream is refused, never used silently. A changed hash is a decision
# to make (re-measure, then update the pin), not an error to work around.
#
# Measured on 2 cores, 90 s of French speech (2026-11-18):
#   small            ~3 min     ← the default
#   medium           > 15 min
#   large-v3-turbo   > 15 min
set -euo pipefail

choice="${1:-small}"
case "$choice" in
  small)          file="ggml-small-q5_1.bin";          sha="ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb" ;;
  medium)         file="ggml-medium-q5_0.bin";         sha="19fea4b380c3a618ec4723c3eef2eb785ffba0d0538cf43f8f235e7b3b34220f" ;;
  large-v3-turbo) file="ggml-large-v3-turbo-q5_0.bin"; sha="394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2" ;;
  *) echo "Modèle inconnu : $choice (small · medium · large-v3-turbo)" >&2; exit 2 ;;
esac

dir="$(cd "$(dirname "$0")" && pwd)/models"
mkdir -p "$dir"
target="$dir/$file"

if [ -f "$target" ] && echo "$sha  $target" | sha256sum -c --status; then
  echo "Déjà présent et vérifié : $target"
  exit 0
fi

url="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$file"
echo "Téléchargement de $file…"
curl -fL --retry 3 -o "$target.part" "$url"

if ! echo "$sha  $target.part" | sha256sum -c --status; then
  rm -f "$target.part"
  echo "Empreinte SHA-256 inattendue pour $file : fichier refusé et supprimé." >&2
  exit 1
fi

mv "$target.part" "$target"
# The worker runs as uid 1654 and only reads the file.
chmod 644 "$target"
echo "Prêt : $target"
echo "Dans .env : SPEECH_MODEL_FILE=$file (seulement si ce n'est pas le modèle « small »)."
