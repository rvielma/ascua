export default function Application(props: { children: (parent: Node) => void }) {
  const frame = view`<div class="application"><main></main></div>`;
  props.children(frame.querySelector("main")!);
  return frame;
}
