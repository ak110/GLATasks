<script module lang="ts">
    interface OpenDialog {
        dialog: HTMLDialogElement;
        previousFocus: HTMLElement | null;
        previousDialog: OpenDialog | undefined;
    }
    const openDialogs: OpenDialog[] = [];
</script>

<script lang="ts">
    import { UI_LAYERS, sectionTitleClass } from "#lib/components/ui/styles.ts";
    import ConfirmDialog from "./ConfirmDialog.svelte";
    import { provideDialogClose } from "./dialog-context.ts";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import { tick, type Snippet } from "svelte";
    import { DIALOG_OPENED_EVENT } from "#lib/client/ui/notification-layer.ts";

    interface Props {
        open?: boolean;
        title?: string;
        label?: string;
        titleTestId?: string;
        testId?: string;
        closeTestId?: string;
        lightbox?: boolean;
        widthClass?: string;
        onClose: () => void;
        draft?: string;
        dirty?: boolean;
        onkeydown?: (event: KeyboardEvent) => void;
        initialFocus?: () => HTMLElement | null | undefined;
        children: Snippet;
    }
    let {
        open = true,
        title,
        label,
        titleTestId,
        testId,
        closeTestId,
        lightbox = false,
        widthClass = "max-w-lg",
        onClose,
        draft,
        dirty = false,
        onkeydown,
        initialFocus,
        children,
    }: Props = $props();
    const titleId = $props.id();

    let cleanDraft: string | undefined;
    let confirmingDiscard = $state(false);
    const isOpen = $derived(open);
    const hasDraft = $derived(isOpen && draft !== undefined);

    $effect(() => {
        confirmingDiscard = false;
        cleanDraft = undefined;
        void isOpen;
        if (!hasDraft) return;
        // pyfltr: allow-comment — 呼び出し元のeffectが欄へ初期値を入れた後の値を、変更前とする。
        void tick().then(() => {
            cleanDraft = draft;
        });
    });

    function requestClose() {
        if (dirty || (cleanDraft !== undefined && draft !== cleanDraft))
            confirmingDiscard = true;
        else onClose();
    }
    provideDialogClose(requestClose);

    function showDialog(dialog: HTMLDialogElement) {
        const entry: OpenDialog = {
            dialog,
            previousFocus:
                document.activeElement instanceof HTMLElement
                    ? document.activeElement
                    : null,
            previousDialog: openDialogs.at(-1),
        };
        dialog.showModal();
        openDialogs.push(entry);
        document.dispatchEvent(new Event(DIALOG_OPENED_EVENT));
        void tick().then(() => {
            if (!dialog.open || openDialogs.at(-1)?.dialog !== dialog) return;
            const target =
                initialFocus?.() ??
                dialog.querySelector<HTMLElement>("input, textarea, select") ??
                dialog.querySelector<HTMLElement>("button");
            target?.focus();
        });
        return () => {
            const wasTop = openDialogs.at(-1) === entry;
            const index = openDialogs.indexOf(entry);
            if (index !== -1) openDialogs.splice(index, 1);
            dialog.close();
            if (!wasTop) return;
            // attachmentの後始末では既にDOMが外れているため、更新後に起点へ戻す。
            void tick().then(() => {
                let target = entry.previousFocus;
                let previous = entry.previousDialog;
                while (previous && !openDialogs.includes(previous)) {
                    target = previous.previousFocus;
                    previous = previous.previousDialog;
                }
                if (openDialogs.at(-1) !== previous) return;
                if (
                    target?.isConnected &&
                    (!previous || previous.dialog.contains(target))
                ) {
                    target.focus();
                } else {
                    previous?.dialog.focus();
                }
            });
        };
    }

    function handleKeydown(event: KeyboardEvent) {
        const dialog = event.currentTarget as HTMLDialogElement;
        if (openDialogs.at(-1)?.dialog !== dialog) return;
        onkeydown?.(event);
        // pyfltr: allow-comment — ブラウザーの既定の処理は、続けて押すとcancelを省いてdialogを閉じる。
        if (
            event.key === "Escape" &&
            !event.defaultPrevented &&
            !event.isComposing
        ) {
            event.preventDefault();
            event.stopPropagation();
            requestClose();
            return;
        }
        if (
            event.defaultPrevented ||
            event.key !== "Tab" ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey
        )
            return;

        const targets = Array.from(
            dialog.querySelectorAll<HTMLElement>(
                "button, input, textarea, select, a[href], [tabindex], [contenteditable]",
            ),
        )
            .filter((element) => {
                const style = getComputedStyle(element);
                return (
                    element.tabIndex >= 0 &&
                    !element.matches(":disabled") &&
                    !element.closest("[hidden], [inert]") &&
                    element.closest("dialog") === dialog &&
                    style.visibility !== "hidden" &&
                    style.visibility !== "collapse" &&
                    element.getClientRects().length > 0
                );
            })
            .sort(
                (left, right) =>
                    (left.tabIndex || Infinity) - (right.tabIndex || Infinity),
            );
        const first = targets[0];
        const last = targets.at(-1);
        const active = document.activeElement;
        if (
            !first ||
            !targets.includes(active as HTMLElement) ||
            (event.shiftKey ? active === first : active === last)
        ) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
            if (!first) dialog.focus();
        }
    }

    function cancel(event: Event) {
        event.preventDefault();
        event.stopPropagation();
        requestClose();
    }

    function closedByBrowser(event: Event) {
        if (openDialogs.some(({ dialog }) => dialog === event.currentTarget))
            onClose();
    }
</script>

{#if open}
    <!-- svelte-ignore a11y_no_redundant_roles -->
    <dialog
        {@attach showDialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : label}
        data-testid={testId}
        oncancel={cancel}
        onclose={closedByBrowser}
        onclick={(event) => {
            if (lightbox && event.target === event.currentTarget)
                requestClose();
        }}
        onkeydown={handleKeydown}
        class={lightbox
            ? `m-auto max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] overflow-visible bg-transparent p-0 backdrop:bg-black/70 ${UI_LAYERS.dialog}`
            : `m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] flex-col overflow-hidden rounded bg-white p-0 text-gray-800 shadow-xl backdrop:bg-black/50 open:flex dark:bg-gray-800 dark:text-gray-100 ${widthClass} ${UI_LAYERS.dialog}`}
    >
        {#if title}
            <div
                class="flex shrink-0 items-center justify-between gap-2 px-6 pt-4 pb-3"
            >
                <h2
                    id={titleId}
                    data-testid={titleTestId}
                    class={sectionTitleClass}
                >
                    {title}
                </h2>
                <IconButton
                    onclick={requestClose}
                    aria-label="閉じる"
                    title="閉じる"
                    data-testid={closeTestId}
                >
                    ✕
                </IconButton>
            </div>
        {:else if lightbox}
            <IconButton
                onclick={requestClose}
                aria-label="閉じる"
                title="閉じる"
                data-testid={closeTestId}
                tone="overlay"
                class="absolute -top-3 -right-3"
            >
                ✕
            </IconButton>
        {/if}
        {#if lightbox}
            {@render children()}
        {:else}
            <div
                class={[
                    "min-h-0 scroll-pb-20 overflow-y-auto px-6 pb-6",
                    title ? "pt-1" : "pt-6",
                ]}
            >
                {@render children()}
            </div>
        {/if}
    </dialog>
{/if}

{#if confirmingDiscard}
    <ConfirmDialog
        open
        title="変更の破棄"
        message="保存していない変更があります。破棄して閉じますか？"
        confirmLabel="破棄して閉じる"
        variant="danger"
        onConfirm={() => {
            confirmingDiscard = false;
            onClose();
        }}
        onCancel={() => (confirmingDiscard = false)}
    />
{/if}
