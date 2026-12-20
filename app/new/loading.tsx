export default function Loading() {
  return (
    <main className="shell narrow" aria-busy="true" aria-label="Loading">
      <div className="sk" style={{ height: 28, width: "45%" }} />
      <div className="sk" style={{ height: 48 }} />
      <div className="card card-pad stack">
        <div className="sk" style={{ height: 18, width: "60%" }} />
        <div className="sk" style={{ height: 18, width: "80%" }} />
        <div className="sk" style={{ height: 18, width: "50%" }} />
      </div>
      <div className="card card-pad stack">
        <div className="sk" style={{ height: 18, width: "70%" }} />
        <div className="sk" style={{ height: 18, width: "40%" }} />
      </div>
    </main>
  );
}
