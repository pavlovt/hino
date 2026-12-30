/** In place of a page that cannot be shown, by the status with which the API refused it. */
export function Failure({ status }: { status: number }) {
  if (status === 404 || status === 403) {
    return (
      <>
        <title>Tracker</title>
        <h1>Not found</h1>
        <p>There is no such page, or it belongs to a project that you are not a member of.</p>
        <a href="/projects">Your projects</a>
      </>
    );
  }
  return (
    <>
      <title>Tracker</title>
      <h1>Something went wrong</h1>
      <p>Try again in a moment.</p>
      <p>
        <button type="button" onClick={() => window.location.reload()}>
          Try again
        </button>
      </p>
      {/* With a target it loads the page anew: this may be the list of projects itself. */}
      <a href="/projects" target="_self">
        Your projects
      </a>
    </>
  );
}

export function Loading() {
  return (
    <>
      <title>Tracker</title>
      <p className="muted">Loading</p>
    </>
  );
}
