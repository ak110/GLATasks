export function getDatabaseUrl() {
    const value = process.env.DATABASE_URL;
    if (!value) {
        throw new Error("DATABASE_URLを指定してから再実行してください。");
    }
    const url = new URL(value);
    if (!url.username) {
        const { DB_APP_USER, DB_APP_PASSWORD } = process.env;
        if (!DB_APP_USER || !DB_APP_PASSWORD) {
            throw new Error(
                "DB_APP_USERとDB_APP_PASSWORDを指定してから再実行してください。",
            );
        }
        url.username = encodeURIComponent(DB_APP_USER);
        url.password = encodeURIComponent(DB_APP_PASSWORD);
    }
    return url.href;
}
