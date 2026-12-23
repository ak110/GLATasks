<script lang="ts">
    import Button from "#lib/components/ui/Button.svelte";
    import { useDialogClose } from "./dialog-context.ts";

    interface Props {
        label?: string;
        disabled?: boolean;
        "data-testid"?: string;
    }

    let { label = "キャンセル", ...rest }: Props = $props();
    const close = useDialogClose();
</script>

<Button {...rest} variant="secondary" size="lg" onclick={close}>{label}</Button>
