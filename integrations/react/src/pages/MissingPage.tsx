import { useFactory } from '@re-runes/react';
import { MemberPage } from 'tracker-client/member-page.rune';
import { tracker } from 'tracker-client/tracker.rune';
import { Failure } from '../components/Failure';

/** For an address that is no page. Who is not signed in is led to the sign-in, as from every other page. */
export function MissingPage() {
  useFactory(() => new MemberPage(tracker));
  return <Failure status={404} />;
}
