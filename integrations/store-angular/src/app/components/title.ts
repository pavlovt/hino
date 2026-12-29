import { Component, input } from '@angular/core';
import { $effect } from '@re-runes/angular';

/** The title of the page while this is in it. */
@Component({ selector: 'app-title', template: '', host: { style: 'display: none' } })
export class Title {
  text = input.required<string>();

  constructor() {
    $effect(() => {
      document.title = this.text();
      return () => (document.title = '');
    });
  }
}
