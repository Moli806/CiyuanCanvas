export default function IndexPage() {
    return (
        <main className="h-full w-full overflow-hidden bg-background">
            <iframe
                src={`${import.meta.env.BASE_URL}home/index.html`}
                title="词元画布首页"
                className="h-full w-full border-0"
            />
        </main>
    );
}
