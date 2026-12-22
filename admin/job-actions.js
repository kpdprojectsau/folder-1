// Use the pinned Decap editor's normal save path for its validation, uploads and sign-in.
// Decap's native Publish action and the job buttons must save the same visibility.
let pendingAction;
const publishFields = {primary_category: "primary category", location: "suburb", summary: "summary", cover_image: "cover photo", cover_alt: "cover photo description"};
const missingPublishFields = data => Object.entries(publishFields)
  .filter(([key]) => !data.get(key)?.trim()).map(([, label]) => label);

CMS.registerEventListener({
  name: "preSave",
  handler: ({ entry }) => {
    if (entry.get("collection") !== "projects") return;
    const data = entry.get("data");
    const status = pendingAction?.url === location.href ? pendingAction.status : "published";
    if (status === "published") {
      const missing = missingPublishFields(data);
      if (missing.length) throw new Error("Before publishing, add the " + missing.join(", ") + ".");
    }
    return data.set("status", status);
  }
});

CMS.registerWidget("job-actions", createClass({
  getInitialState() { return { busy: false, message: "" }; },
  async save(value) {
    if (this.state.busy) return;
    this.setState({ busy: true, message: "" });
    if (value === "published") {
      const missing = missingPublishFields(this.props.entry.get("data"));
      if (missing.length) {
        this.setState({ busy: false, message: "Before publishing, add the " + missing.join(", ") + "." });
        return;
      }
    }
    pendingAction = {url: location.href, status: value};
    this.props.onChange(value);
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    try {
      // Decap debounces its dirty-state check after a field change.
      function publishButton() {
        return [...document.querySelectorAll('[role="button"][aria-haspopup="true"]')]
          .find(button => button.textContent.trim() === "Publish");
      }
      await new Promise(resolve => setTimeout(resolve, 350));
      const deadline = performance.now() + 2000;
      while (!publishButton() && performance.now() < deadline) await frame();
      const publish = publishButton();
      if (!publish) {
        this.setState({ message: "Check the form for required details or changes to save." });
        return;
      }
      publish.click();
      await frame();
      const menuItem = () => [...document.querySelectorAll('[role="menuitem"]')]
        .find(el => el.textContent.trim() === "Publish now");
      while (!menuItem() && performance.now() < deadline) await frame();
      const item = menuItem();
      if (!item) throw new Error("Save menu unavailable");
      item.click();
    } catch {
      this.setState({ message: "Use the toolbar’s Publish menu to finish saving." });
    } finally {
      this.setState({ busy: false });
    }
  },
  componentWillUnmount() { pendingAction = undefined; },
  render() {
    return h("div", { className: "job-actions", "data-fallback": this.state.message.startsWith("Use the toolbar") },
      h("p", {}, "Job status: " + (this.props.value || "draft")),
      ...[["draft","Save draft"],["published","Publish"],["archived","Archive"]].map(([value,label]) =>
        h("button", { key:value, type:"button", disabled:this.state.busy, onClick:()=>this.save(value) },label)),
      h("span", { role:"status" }, this.state.message));
  }
}));

// Start each subsequent edit with the committed entry, including its new status.
CMS.registerEventListener({
  name: "postSave",
  handler: ({ entry }) => {
    if (entry.get("collection") === "projects") {
      setTimeout(() => { window.location.hash = "/collections/projects"; }, 150);
    }
  }
});
