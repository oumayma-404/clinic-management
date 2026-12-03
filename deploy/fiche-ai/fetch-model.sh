#!/usr/bin/env bash
# Fetches the model the `fiche-ai` worker reads (« Remplir la fiche » suggestions, features/fiche-from-text) into
# deploy/fiche-ai/models/, and refuses it unless its SHA-256 is the one pinned below.
#
#   bash deploy/fiche-ai/fetch-model.sh               # the default: Qwen3 4B Instruct 2507, Q4_K_M (~2,5 Go)
#   bash deploy/fiche-ai/fetch-model.sh qwen3-1.7b    # smaller and faster, weaker — see the table
#
# Both are Qwen3 (Apache 2.0 licence), published on Hugging Face. Free to use, nothing to sign up for, and nothing is
# sent anywhere: the file is downloaded once and read locally. The URL names a fixed revision, not « main ».
#
# ⚠️ The hash is the whole point of this script. A model decides what the fiche offers to write in a patient's
# record, so a file that changed upstream is refused, never used silently. A changed hash is a decision to make
# (re-measure, then update the pin), not an error to work around.
#
# Measured on 2 cores: see deploy/README.md § « Remplir la fiche — suggestions ».
set -euo pipefail

choice="${1:-qwen3-4b}"
case "$choice" in
  qwen3-4b)
    file="Qwen3-4B-Instruct-2507-Q4_K_M.gguf"
    url="https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9/$file"
    sha="3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597" ;;
  qwen3-1.7b)
    file="Qwen3-1.7B-Q8_0.gguf"
    url="https://huggingface.co/Qwen/Qwen3-1.7B-GGUF/resolve/90862c4b9d2787eaed51d12237eafdfe7c5f6077/$file"
    sha="061b54daade076b5d3362dac252678d17da8c68f07560be70818cace6590cb1a" ;;
  *) echo "Modèle inconnu : $choice (qwen3-4b · qwen3-1.7b)" >&2; exit 2 ;;
esac

dir="$(cd "$(dirname "$0")" && pwd)/models"
mkdir -p "$dir"
target="$dir/$file"

if [ -f "$target" ] && echo "$sha  $target" | sha256sum -c --status; then
  echo "Déjà présent et vérifié : $target"
  exit 0
fi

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
echo "Dans .env : FICHE_AI_MODEL_FILE=$file (seulement si ce n'est pas le modèle par défaut)."
