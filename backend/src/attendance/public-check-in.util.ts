import { CheckInMethod } from '@prisma/client';

/** Safe public check-in payload: no email, phone, role, user ids, or photos. */
export type PublicCheckInView = {
  attendanceId: string;
  checkInTime: Date;
  method: CheckInMethod;
  sessionSlot: string;
  member: {
    firstName: string;
    lastName: string;
    nickname: string | null;
    communityId: string;
  };
  event: {
    id: string;
    title: string;
  };
};

export function toPublicCheckInView(attendance: {
  id: string;
  checkInTime: Date;
  method: CheckInMethod;
  sessionSlot: string;
  member: {
    firstName: string;
    lastName: string;
    nickname: string | null;
    communityId: string;
  };
  event: {
    id: string;
    title: string;
  };
}): PublicCheckInView {
  return {
    attendanceId: attendance.id,
    checkInTime: attendance.checkInTime,
    method: attendance.method,
    sessionSlot: attendance.sessionSlot,
    member: {
      firstName: attendance.member.firstName,
      lastName: attendance.member.lastName,
      nickname: attendance.member.nickname,
      communityId: attendance.member.communityId,
    },
    event: {
      id: attendance.event.id,
      title: attendance.event.title,
    },
  };
}
