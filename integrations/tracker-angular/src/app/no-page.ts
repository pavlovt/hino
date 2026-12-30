import { Component } from '@angular/core';
import { useTitle } from './title.rune';

@Component({
  selector: 'app-no-page',
  host: { style: 'display: contents' },
  template: `
    <h1>Not in this check</h1>
    <p>This app has the sign-in and the board of a project, <code>/projects/&lt;id&gt;</code>. The React tracker has all pages.</p>
  `,
})
export class NoPage {
  title = useTitle(() => undefined);
}
