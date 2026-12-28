<script lang="ts">
    import {
        QueryClientProvider,
        type QueryClient,
    } from "@tanstack/svelte-query";
    import { setContext, type ComponentProps } from "svelte";
    import Page from "./+page.svelte";

    let {
        client,
        data,
    }: {
        client: QueryClient;
        data: Pick<
            ComponentProps<typeof Page>["data"],
            | "authenticatedUntil"
            | "passwordEnabled"
            | "passkeys"
            | "passkeysLoadedAt"
            | "recovery_user_id"
        >;
    } = $props();
    setContext("themeContext", { theme: "system", changeTheme: () => {} });
</script>

<QueryClientProvider {client}>
    <Page data={data as ComponentProps<typeof Page>["data"]} />
</QueryClientProvider>
