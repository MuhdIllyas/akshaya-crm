//Notification Service
import { io } from '../server.js';

const socketNotifications = {
  emitNotification: (recipientStaffId, notification) => {
    if (io) io.to(`user:${recipientStaffId}`).emit('notification', notification);
  },

  // counts: { unread, unread_desk, unread_phone }
  emitUnreadCount: (recipientStaffId, counts) => {
    if (io) io.to(`user:${recipientStaffId}`).emit('notification_count', counts);
  },

  emitNotificationUpdated: (recipientStaffId, notification) => {
    if (io) io.to(`user:${recipientStaffId}`).emit('notification_updated', notification);
  },

  emitNotificationDeleted: (recipientStaffId, notificationId) => {
    if (io) io.to(`user:${recipientStaffId}`).emit('notification_deleted', { id: notificationId });
  }
};

export default socketNotifications;