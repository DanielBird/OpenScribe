/** Puts `text` in place of what is selected in a box, as if typed. The box fires `input`. */
export function insertText(box: HTMLTextAreaElement, text: string): void {
  // insertText keeps Ctrl+Z working, which setting the value would not. It fires `input` itself.
  const inserted =
    typeof document.execCommand === 'function' && document.execCommand('insertText', false, text);
  if (inserted) return;
  box.setRangeText(text, box.selectionStart, box.selectionEnd, 'end');
  box.dispatchEvent(new Event('input', { bubbles: true }));
}
