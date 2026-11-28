/** Runs in the page (chrome.scripting.executeScript `func`): scroll the window and every scrollable list to the bottom so lazy lists load more cards. */
export async function autoScroll(rounds: number): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    window.scrollTo(0, document.documentElement.scrollHeight);
    for (const el of document.querySelectorAll("*")) {
      const e = el as HTMLElement;
      if (e.scrollHeight > e.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight;
    }
    await new Promise((r) => setTimeout(r, 900));
  }
  window.scrollTo(0, 0);
}
