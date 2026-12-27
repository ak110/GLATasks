<script lang="ts">
    import ActionMenu from "./ActionMenu.svelte";

    interface Props {
        onEdit: () => void;
    }

    let { onEdit }: Props = $props();
</script>

<ActionMenu label="操作" triggerTestId="menu-trigger" menuTestId="menu-frame">
    <a href="#security">設定</a>
    <button type="button" onclick={onEdit}>編集</button>
    <button type="button" disabled>無効</button>
    <form onsubmit={(e) => e.preventDefault()}>
        <button type="submit">ログアウト</button>
    </form>
</ActionMenu>
