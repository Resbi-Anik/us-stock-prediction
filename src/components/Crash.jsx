import { Component } from "react";

/**
 * Shown in place of a page that failed to draw: without it the window would
 * stay empty. Plain elements only, in case it is the theme that failed.
 */
export default class Crash extends Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  again = () => {
    window.history.replaceState(null, ""); // the stock that was open may be what failed
    window.location.reload();
  };
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" style={{ font: "16px/1.6 system-ui, sans-serif", maxWidth: 480, margin: "14vh auto 0", padding: "0 20px" }}>
        <h1 style={{ fontSize: "1.4rem" }}>This page could not be shown</h1>
        <p>Something went wrong in the app. Your lists are kept on the server and are not affected.</p>
        <button type="button" onClick={this.again} style={{ font: "inherit", fontWeight: 600, padding: "10px 18px", borderRadius: 10, cursor: "pointer" }}>
          Load it again
        </button>
        <p style={{ fontSize: "0.85rem", marginTop: 24 }}>
          If it keeps happening, tell us on the project&apos;s <a href="https://github.com/Resbi-Anik/us-stock-prediction/issues" rel="noopener">issues page</a>.
        </p>
      </div>
    );
  }
}
