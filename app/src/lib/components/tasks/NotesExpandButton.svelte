<script lang="ts">
    import IconButton from "#lib/components/ui/IconButton.svelte";
    interface Props {
        expanded: boolean;
        onclick: () => void;
    }
    let { expanded, onclick }: Props = $props();
</script>

<IconButton
    {onclick}
    class="shrink-0"
    aria-label={expanded ? "notesを折りたたむ" : "notesを展開"}
    title={expanded ? "折りたたむ" : "展開"}
>
    {expanded ? "▲" : "▼"}
</IconButton>
