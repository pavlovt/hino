// Who may do what in a project: one place that every controller asks.
import { ForbiddenException, Injectable, inject, NotFoundException } from 'hinojs'
import { Repository } from './database.js'

@Injectable()
export class MemberService extends Repository('members', { key: ['projectId', 'userId'] }) {}

@Injectable()
export class ProjectAccess {
  private members = inject(MemberService)

  /**
   * Throws unless the user is a member. A stranger gets a 404 and not a 403, which would say that the
   * project exists.
   */
  async member(projectId: string, userId: string) {
    const member = await this.members.findById({ projectId, userId })
    if (!member) throw new NotFoundException('No such project')
    return member
  }

  async owner(projectId: string, userId: string) {
    const member = await this.member(projectId, userId)
    if (member.role !== 'owner') throw new ForbiddenException('Only the owner of the project may do this')
    return member
  }
}
