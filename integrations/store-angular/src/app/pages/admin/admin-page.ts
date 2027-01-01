import { NgTemplateOutlet } from '@angular/common';
import { Component, contentChild, input, TemplateRef } from '@angular/core';
import { $derived, $effect } from '@re-runes/angular';
import type { Resource } from '@re-runes/angular/reactivity';
import { refused, type Refusal } from 'store-client/client';
import { Waiting } from '../../components/waiting';
import { noSession } from 'store-client/actions';
import { shop } from 'store-client/shop.rune';

const links = [
  { href: '/admin', name: 'Products' },
  { href: '/admin/orders', name: 'Orders' },
  { href: '/admin/products/new', name: 'New product' },
];

/**
 * The frame of a page of the admin. The page is in an `<ng-template>`, so that nothing of it is made before there is an
 * answer: what is projected by `<ng-content>` is made by the parent whether it is shown or not.
 */
@Component({
  selector: 'app-admin-page',
  imports: [NgTemplateOutlet, Waiting],
  host: { style: 'display: contents' },
  template: `
    <!-- Also when there is an older answer: who may no longer see it does not. -->
    @if (status === 401) {
      <p class="quiet">Loading…</p>
    } @else if (status === 403) {
      <app-waiting [on]="on()" />
    } @else {
      <div class="acc">
        <nav class="subnav" aria-label="Admin">
          <ul>
            @for (link of links; track link.href) {
              <li>
                <a [href]="link.href" [attr.aria-current]="router.url.pathname === link.href ? 'page' : null">
                  {{ link.name }}
                </a>
              </li>
            }
          </ul>
        </nav>
        @if (on().error && on().current) {
          <p class="problem" role="alert">
            This page could not be loaded again, and may be old.
            <button class="plain" (click)="again()">Try again</button>
          </p>
        }
        @if (on().current) {
          <ng-container [ngTemplateOutlet]="content()" />
        } @else {
          <app-waiting [on]="on()" />
        }
      </div>
    }
  `,
})
export class AdminPage {
  /** What the page shows. The store says with it who may see the page: a guest is sent to sign in, a customer sees 403. */
  on = input.required<Pick<Resource<unknown>, 'current' | 'loading' | 'error' | 'refetch'>>();
  content = contentChild.required(TemplateRef);
  router = shop.router;
  links = links;
  status = $derived.by(() => refused(this.on().error)?.status);

  constructor() {
    const isGuest = $derived.by(() => this.status === 401 && !this.on().loading);
    $effect(() => {
      if (!isGuest) return;
      noSession(shop.router.url.pathname + shop.router.url.search);
    });
  }

  again() {
    void this.on().refetch();
  }
}

/** `variants.0.sku` as "variant 1 sku". */
const named = (path: string) =>
  path.replace(/^variants\.(\d+)/, (_, at: string) => `variant ${Number(at) + 1}`).replaceAll('.', ' ');

/** What was refused, above the forms of a page. */
@Component({
  selector: 'app-admin-refused',
  host: { style: 'display: contents' },
  template: `
    @if (refusal(); as refusal) {
      <div class="problem" role="alert">
        <p>{{ refusal.message }}</p>
        @if (refusal.issues.length > 0) {
          <ul>
            @for (issue of refusal.issues; track issue.path + issue.message) {
              <li>{{ named(issue.path) }}: {{ issue.message }}</li>
            }
          </ul>
        }
      </div>
    }
  `,
})
export class AdminRefused {
  refusal = input.required<Refusal | undefined>();
  named = named;
}
