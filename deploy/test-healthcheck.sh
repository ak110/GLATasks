#!/usr/bin/env bash
set -euo pipefail

export COMPOSE_PROFILES=production GLATASKS_IMAGE=expected
curl() { return 0; }
sleep() { return 0; }
docker() {
    case "$1" in
        compose)
            if [[ "$state" == switched ]]; then echo replacement; else echo target; fi
            ;;
        exec)
            [[ "$2" == target ]] || return 1
            if [[ "$state" == down ]]; then return 1; fi
            if [[ "$state" == starting ]]; then
                state=up
                return 1
            fi
            if [[ "$state" == replaced ]]; then state=switched; fi
            node --input-type=module --eval="
                globalThis.fetch = async (url, options) => {
                    if (process.env.state === 'redirect' && options.redirect === 'error') process.exit(1);
                    return Response.json({status: 'ok'});
                };
                ${5#--eval=}"
            ;;
        image) echo new ;;
        inspect)
            if [[ "$state" == switched && "${*: -1}" == target ]]; then
                echo 'old old false'
            else
                echo 'expected new true'
            fi
            ;;
        *) return 1 ;;
    esac
}
export -f curl sleep docker
for state in down redirect replaced; do
    if state="$state" bash deploy/healthcheck.sh 2>/dev/null; then
        echo "本番の疎通確認が $state を成功と判定しました" >&2
        exit 1
    fi
done
state=starting bash deploy/healthcheck.sh
