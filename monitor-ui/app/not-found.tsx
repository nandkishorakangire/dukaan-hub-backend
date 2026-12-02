import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="page-content" style={{ padding: 24 }}>
      <section className="panel" style={{ maxWidth: 720, margin: '40px auto' }}>
        <header className="panel-head">
          <div>
            <h2>Page not found</h2>
            <p>The monitor page you requested does not exist.</p>
          </div>
        </header>
        <div className="panel-body" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <p style={{ margin: 0, color: 'var(--muted, #8b9ab5)' }}>
            Check the URL or return to the dashboard.
          </p>
          <Link href="/" className="refresh-btn" style={{ marginLeft: 'auto', textDecoration: 'none' }}>
            Go to dashboard
          </Link>
        </div>
      </section>
    </main>
  );
}
