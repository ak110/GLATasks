<script lang="ts">
    import Button from "#lib/components/ui/Button.svelte";
    import { useDialogClose } from "./dialog-context.ts";

    interface Props {
        label?: string;
        disabled?: boolean;
        busy?: boolean;
        onclick?: () => void;
        "data-testid"?: string;
    }

    const close = useDialogClose();
    let { label = "キャンセル", onclick = close, ...rest }: Props = $props();
</script>

<Button {...rest} variant="secondary" size="lg" {onclick}>{label}</Button>
