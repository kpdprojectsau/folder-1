// Use the pinned Decap editor's normal save path for its validation, uploads and sign-in.
CMS.registerWidget("job-actions", createClass({
  getInitialState() { return { busy: false, message: "" }; },
  async save(value) {
    if (this.state.busy) return;
    this.setState({ busy: true, message: "" });
    if (value === "published") {
      const fields = {primary_category: "primary category", location: "suburb", summary: "summary", cover_image: "cover photo", cover_alt: "cover photo description"};
      const missing = Object.entries(fields).filter(([key]) => !this.props.entry.getIn(["data", key])?.trim());
      if (missing.length) {
        this.setState({ busy: false, message: "Before publishing, add the " + missing.map(([,label]) => label).join(", ") + "." });
        return;
      }
    }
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
