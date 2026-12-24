<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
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
    <Icon name={expanded ? "collapse" : "expand"} />
</IconButton>
