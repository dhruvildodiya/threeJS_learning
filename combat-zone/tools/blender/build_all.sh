#!/bin/bash
# Builds view models: build_all.sh [weapon ...]. Set PREVIEW, SHOTS and VIEWS for renders.
cd "$(dirname "$0")" || exit 1
BLENDER=${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}
export PYTHONDONTWRITEBYTECODE=1
[ $# -eq 0 ] && set -- pulse_rifle plasma_shotgun rail_sniper arc_pistol vortex_smg heavy_rifle
status=0
for name in "$@"; do
  log=$("$BLENDER" -b --factory-startup -P "build_$name.py" ${PREVIEW:+-- "$PREVIEW"} 2>&1)
  if grep -q "^DONE" <<<"$log"; then grep "^DONE" <<<"$log"; else tail -15 <<<"$log"; status=1; fi
done
exit $status
