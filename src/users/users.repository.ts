import { Injectable } from '@nestjs/common';
import { EmailChangeStatus, Prisma } from '@prisma/client';
import { DbService } from '../db/db.service';
import { publicUserSelect } from './user.select';

@Injectable()
export class UsersRepository {
  constructor(private readonly db: DbService) {}

  findByEmail(email: string) { return this.db.findOne('user', { where: { email } }); }
  findByPhone(phone: string) { return this.db.findOne('user', { where: { phone } }); }
  findByOAuth(provider: string, subject: string) { return this.db.findFirst('user', { where: { oauth_provider: provider, oauth_subject: subject }, select: publicUserSelect }); }
  findPublicById(id: string) { return this.db.findOne('user', { where: { id }, select: publicUserSelect }); }
  findByIdSelect(id: string, select: Prisma.UserSelect) { return this.db.findOne('user', { where: { id }, select }); }
  findById(id: string) { return this.db.findOne('user', { where: { id } }); }

  create(data: Prisma.UserCreateInput) { return this.db.create('user', { data, select: publicUserSelect }); }
  updateById(id: string, data: Prisma.UserUpdateInput) { return this.db.updateOne('user', { where: { id }, data, select: publicUserSelect }); }
  updateRaw(id: string, data: Prisma.UserUpdateInput) { return this.db.updateOne('user', { where: { id }, data }); }

  findEmailChangeById(id: string) { return this.db.findOne('emailChangeRequest', { where: { id } }); }
  findPendingEmailChange(userId: string) { return this.db.findFirst('emailChangeRequest', { where: { user_id: userId, status: EmailChangeStatus.pending }, orderBy: { created_at: 'desc' } }); }
  createEmailChange(data: Prisma.EmailChangeRequestUncheckedCreateInput) { return this.db.create('emailChangeRequest', { data }); }
  latestEmailChange(userId: string) { return this.db.findFirst('emailChangeRequest', { where: { user_id: userId }, orderBy: { created_at: 'desc' } }); }
  listEmailChanges(status?: EmailChangeStatus) { return this.db.findMany('emailChangeRequest', { where: status ? { status } : {}, orderBy: { created_at: 'asc' }, include: { user: { select: publicUserSelect } } }); }
  updateEmailChange(id: string, data: Prisma.EmailChangeRequestUncheckedUpdateInput) { return this.db.updateOne('emailChangeRequest', { where: { id }, data, include: { user: { select: publicUserSelect } } }); }

  listUsers(where: Prisma.UserWhereInput, page: number, limit: number) {
    return this.db.transaction([
      this.db.findMany('user', { where, select: publicUserSelect, orderBy: { created_at: 'desc' }, skip: (page - 1) * limit, take: limit }),
      this.db.count('user', { where }),
    ]);
  }

  updateUserWithSessionRevocation(id: string, data: Prisma.UserUpdateInput) {
    return this.db.transaction([
      this.db.updateMany('refreshToken', { where: { user_id: id, revoked_at: null }, data: { revoked_at: new Date() } }),
      this.db.updateOne('user', { where: { id }, data, select: publicUserSelect }),
    ]);
  }

  approveEmailChangeTx(request: { id: string; user_id: string; new_email: string }, adminId: string) {
    return this.db.transaction(async (tx: any) => {
      const owner = await tx.user.findUnique({ where: { email: request.new_email }, select: { id: true } });
      if (owner && owner.id !== request.user_id) { throw new Error('EMAIL_IN_USE'); }
      await tx.user.update({ where: { id: request.user_id }, data: { email: request.new_email } });
      return tx.emailChangeRequest.update({ where: { id: request.id }, data: { status: EmailChangeStatus.approved, reviewed_by_id: adminId, reviewed_at: new Date() }, include: { user: { select: publicUserSelect } } });
    });
  }
}
