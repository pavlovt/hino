import type { ResultOf } from 'gql.tada';
import { graphql } from './graphql';

/**
 * Who is signed in, as the header names them. The queries of what belongs to one visitor ask for it too: the session can
 * change in another tab, and their answer is then the first that a page hears of it.
 */
export const ViewerFields = graphql(`
  fragment ViewerFields on Viewer {
    id
    name
    role
  }
`);

export type ViewerAnswer = ResultOf<typeof ViewerFields>;
