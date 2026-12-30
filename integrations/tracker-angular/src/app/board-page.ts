import { Component } from '@angular/core';
import { $derived } from '@re-runes/angular';
import type { Status, Task } from 'tracker-api/client';
import { BoardPage as Board } from 'tracker-client/board.rune';
import { tracker } from 'tracker-client/tracker.rune';
import { ActionForm } from './action-form';
import { useTitle } from './title.rune';

@Component({
  selector: 'app-board',
  imports: [ActionForm],
  host: { style: 'display: contents' },
  template: `
    @if (page.failure) {
      <h1>{{ page.failure === 404 ? 'Not found' : 'Something went wrong' }}</h1>
      @if (page.failure === 404) {
        <p>There is no such page, or it belongs to a project that you are not a member of.</p>
      } @else {
        <p>Try again in a moment.</p>
      }
    } @else if (page.project.current && page.tasks.current) {
      <div>
        <div class="row between">
          <h1>{{ page.project.current.name }}</h1>
          <a [href]="'/projects/' + page.id + '/settings'">Members and settings</a>
        </div>
        @if (page.project.current.description) {
          <p class="muted">{{ page.project.current.description }}</p>
        }

        <!-- By its key: another filter in the address, for example by Back, starts a new form. -->
        @for (key of [router.url.search]; track key) {
          <form class="row" role="search" (submit)="filter($event)">
            <input
              name="search"
              type="search"
              placeholder="Search tasks"
              aria-label="Search tasks"
              [attr.value]="page.search"
            />
            <select name="assignee" aria-label="Assigned to">
              <option value="">Everybody</option>
              @for (member of page.project.current.members; track member.id) {
                <option [value]="member.id" [selected]="member.id === page.assignee">{{ member.name }}</option>
              }
            </select>
            <button type="submit" class="quiet">Filter</button>
          </form>
        }

        <div class="board">
          @for (column of columns; track column.value) {
            <section [attr.data-status]="column.value" [attr.aria-label]="column.label">
              <h2>{{ column.label }} <span class="muted">{{ column.tasks.length }}</span></h2>
              <ul class="plain">
                @for (card of column.tasks; track card.task.id) {
                  <li>
                    <a [href]="'/tasks/' + card.task.id">{{ card.task.title }}</a>
                    <p class="small muted">{{ dueOf(card.task) }}</p>
                    <div class="row">
                      @for (move of card.moves; track move.value) {
                        <form [run]="move.run" [label]="move.label" button="quiet slim"></form>
                      }
                    </div>
                  </li>
                }
              </ul>
            </section>
          }
        </div>

        <form class="row" [run]="add" label="Add task" [resets]="true">
          <input name="title" placeholder="What needs to be done?" aria-label="New task" required maxlength="200" />
        </form>
      </div>
    }
  `,
})
export class BoardPage {
  router = tracker.router;
  page = new Board(tracker);
  title = useTitle(() => this.page.project.current?.name);
  // The function of a button is made with the card, and not at each render, so that the input of the form stays.
  columns = $derived.by(() =>
    this.page.columns.map((column) => ({
      ...column,
      tasks: column.tasks.map((task) => ({ task, moves: this.movesOf(task, column.moves) })),
    })),
  );

  private movesOf(task: Task, moves: { value: Status; label: string }[]) {
    return moves.map(({ value, label }) => ({ value, label, run: () => this.page.move(task, value) }));
  }

  dueOf(task: Task) {
    return [task.assignee?.name, task.dueOn && `due ${task.dueOn}`].filter(Boolean).join(', ');
  }

  filter(event: Event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    this.page.filter({ search: String(form.get('search')), assignee: String(form.get('assignee')) });
  }

  readonly add = (form: FormData) => this.page.add({ title: String(form.get('title')) });
}
