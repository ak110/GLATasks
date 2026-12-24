import os
import signal
import subprocess
import sys

import psutil
from pyfltr.command import execution_slot


def main() -> int:
    if len(sys.argv) < 3:
        print("使い方: run_in_slot.py <表示名> <コマンド> [引数...]", file=sys.stderr)
        return 2
    label, *command = sys.argv[1:]
    launcher = psutil.Process().parent()
    origin = launcher.ppid() if launcher else None
    received: list[int] = []
    child: subprocess.Popen[bytes] | None = None

    def on_signal(signum: int, _frame: object) -> None:
        received.append(signum)
        if child is not None:
            child.send_signal(signum)

    # pyfltr: allow-comment — 例外で抜けると枠を持たない子が残りうるため、ハンドラーは記録と子への転送だけを行う。
    for signum in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
        # pyfltr: allow-comment — nohupなどが無視させたシグナルでは止めない。
        if signal.getsignal(signum) != signal.SIG_IGN:
            signal.signal(signum, on_signal)

    def should_abort() -> bool:
        # pyfltr: allow-comment — uvxかその起動元だけが強制終了された時も、待ち続けて後から始めない。
        try:
            abandoned = launcher is None or os.getppid() != launcher.pid or launcher.ppid() != origin
        except psutil.Error:
            abandoned = True
        return bool(received) or abandoned

    def on_wait(_owner: execution_slot.SlotOwner | None) -> None:
        holders = " ／ ".join(
            f"{owner.label or 'pyfltr'}（pid={owner.pid}、cwd={owner.cwd}）" for owner in execution_slot.read_owners()
        )
        print(
            f"{label}: ホスト共通の検証の実行枠が空くのを待っています。空けば自動で始まります。"
            f"保持者: {holders or '記録を読めません'}",
            file=sys.stderr,
            flush=True,
        )

    try:
        with execution_slot.hold(label=label, should_abort=should_abort, on_wait=on_wait):
            if should_abort():
                raise execution_slot.WaitAborted
            # pyfltr: allow-comment — makeのjobserverと、起動元が渡した作業ツリーのロックを子へ引き継ぐ。
            child = subprocess.Popen(command, close_fds=False)
            if received:
                child.send_signal(received[-1])
            returncode = child.wait()
    except execution_slot.WaitAborted:
        print(f"{label}: 始める前に中断されたため、実行せずに終わりました。", file=sys.stderr, flush=True)
        return 128 + (received[0] if received else signal.SIGTERM)
    return returncode if returncode >= 0 else 128 - returncode


if __name__ == "__main__":
    sys.exit(main())
