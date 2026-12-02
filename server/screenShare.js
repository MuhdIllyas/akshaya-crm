// screenShare.js
// View-only screen sharing for Akshaya Sahayi (WebRTC signaling over Socket.IO).
//
// Who can see whom:
//   - superadmin -> any staff or admin, any centre (no extra approval)
//   - admin      -> any staff of their own centre (no extra approval)
//   - staff      -> a colleague in their OWN centre, only after that colleague
//                   allows them (approves a request, or invites them to help)
//
// The server never sees the video. It only:
//   1. keeps a live list of who is online / sharing,
//   2. checks permissions,
//   3. relays WebRTC offers/answers/ICE candidates between a viewer and a sharer,
//   4. writes every start / stop / view / request / grant to audit_logs.
//
// Multi-tenant: every socket carries its organization (from the token, like the
// main socket server). Nobody ever sees or reaches a screen in another
// organization, and audit rows go to that organization's own database.
//
// Wired in server.js:  registerScreenShare(socketServer);

import jwt from 'jsonwebtoken';
import pool from './db.js';
import { runWithTenant } from './tenancy/context.js';
import { DEFAULT_ORG_SLUG, getOrgBySlug } from './tenancy/registry.js';

const VIEWER_ROLES = ['admin', 'superadmin'];
const ALLOWED_ROLES = ['staff', 'supervisor', 'admin', 'superadmin'];
const QUALITY_VALUES = ['thumb', 'full'];

// STUN is enough on most networks. For centres behind strict routers / mobile
// data, add a TURN server (e.g. coturn on your VPS) in .env:
//   TURN_URL=turn:your-domain.com:3478,turns:your-domain.com:5349
//   TURN_USERNAME=akshaya
//   TURN_PASSWORD=secret
const iceServers = () => {
  const list = [{ urls: 'stun:stun.l.google.com:19302' }];
  if (process.env.TURN_URL) {
    list.push({
      urls: process.env.TURN_URL.split(',').map((u) => u.trim()),
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_PASSWORD,
    });
  }
  return list;
};

const audit = (org, user, action, details, centreId) =>
  runWithTenant(org, async () => {
    try {
      await pool.query(
        `INSERT INTO audit_logs (action, performed_by, details, centre_id, created_at)
         VALUES ($1, $2, $3, $4, NOW())`,
        [action, user?.username || 'system', details, centreId || null]
      );
    } catch (err) {
      console.error('screenShare.js: audit log failed:', err.message);
    }
  });

const centreNames = new Map();
const getCentreName = (org, centreId) =>
  runWithTenant(org, async () => {
    if (!centreId) return 'No centre';
    const key = `${org.slug}|${centreId}`;
    if (centreNames.has(key)) return centreNames.get(key);
    try {
      const r = await pool.query('SELECT name FROM centres WHERE id = $1', [centreId]);
      const name = r.rows[0]?.name || `Centre ${centreId}`;
      centreNames.set(key, name);
      return name;
    } catch {
      return `Centre ${centreId}`;
    }
  });

export default function registerScreenShare(io) {
  const nsp = io.of('/screen');

  // socketId -> { userId, username, role, centreId, centreName, sharing, startedAt }
  const presence = new Map();
  // viewerSocketId -> Set(sharerSocketId)   (active video connections)
  const pairs = new Map();
  // sharerSocketId -> Set(viewerSocketId)   (staff-to-staff approvals, cleared when sharing stops)
  const grants = new Map();

  const isPaired = (a, b) => pairs.get(a)?.has(b) || pairs.get(b)?.has(a);

  // Who shows up in a socket's list
  const canList = (viewerSocket, targetId, target) => {
    if (!viewerSocket || !target || targetId === viewerSocket.id) return false;
    if (viewerSocket.org?.slug !== target.orgSlug) return false; // never across organizations
    const u = viewerSocket.user;
    if (u.role === 'superadmin') return target.role !== 'superadmin';
    if (u.role === 'admin') {
      return !VIEWER_ROLES.includes(target.role) && String(u.centre_id) === String(target.centreId);
    }
    // staff / supervisor: colleagues (and their admin) in the same centre
    return u.centre_id != null && String(u.centre_id) === String(target.centreId);
  };

  // Who may actually watch
  const canWatch = (viewerSocket, targetId, target) => {
    if (!canList(viewerSocket, targetId, target)) return false;
    if (VIEWER_ROLES.includes(viewerSocket.user.role)) return true;
    return grants.get(targetId)?.has(viewerSocket.id) || false;
  };

  const listFor = (viewerSocket) =>
    [...presence.entries()]
      .filter(([id, p]) => canList(viewerSocket, id, p))
      .map(([socketId, p]) => {
        const { orgSlug, ...pub } = p; // eslint-disable-line no-unused-vars
        return { socketId, ...pub, canWatch: p.sharing && canWatch(viewerSocket, socketId, p) };
      });

  const broadcastList = () => {
    for (const s of nsp.sockets.values()) s.emit('staff:list', listFor(s));
  };

  // ---- auth on connect (token sent in socket.handshake.auth.token) ----
  nsp.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('Unauthorized'));
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded.type === 'device' || !ALLOWED_ROLES.includes(decoded.role)) {
        return next(new Error('Not allowed'));
      }
      const org = await getOrgBySlug(decoded.org || DEFAULT_ORG_SLUG);
      if (!org || org.status !== 'active') return next(new Error('Organization not available'));
      socket.org = org;
      socket.user = {
        id: decoded.id,
        username: decoded.username,
        role: decoded.role,
        centre_id: decoded.centre_id,
      };
      next();
    } catch {
      next(new Error('Invalid or expired token'));
    }
  });

  nsp.on('connection', (socket) => {
    const user = socket.user;
    const org = socket.org;

    socket.emit('ice:config', iceServers());

    // Everyone except superadmin can share.
    if (user.role !== 'superadmin') {
      presence.set(socket.id, {
        userId: user.id,
        username: user.username,
        role: user.role,
        centreId: user.centre_id,
        orgSlug: org.slug,
        centreName: `Centre ${user.centre_id}`,
        sharing: false,
        startedAt: null,
      });
      getCentreName(org, user.centre_id).then((name) => {
        const p = presence.get(socket.id);
        if (p) p.centreName = name;
        broadcastList();
      });
    }

    socket.emit('staff:list', listFor(socket));

    // A page that mounts after the socket is already connected asks for a resend.
    socket.on('screen:sync', () => {
      socket.emit('ice:config', iceServers());
      socket.emit('staff:list', listFor(socket));
    });

    // ---------------- sharer events ----------------
    socket.on('share:started', () => {
      const me = presence.get(socket.id);
      if (!me || me.sharing) return;
      me.sharing = true;
      me.startedAt = new Date().toISOString();
      audit(org, user, 'Screen Share Started', `${user.username} started sharing their screen`, me.centreId);
      broadcastList();
    });

    const endShare = (reason) => {
      const me = presence.get(socket.id);
      if (!me || !me.sharing) return;
      me.sharing = false;
      me.startedAt = null;
      grants.delete(socket.id);
      for (const [viewerId, set] of pairs) {
        if (set.delete(socket.id)) nsp.to(viewerId).emit('share:ended', { socketId: socket.id });
      }
      audit(org, user, 'Screen Share Stopped', `${user.username} stopped sharing (${reason})`, me.centreId);
    };

    socket.on('share:stopped', () => {
      endShare('stopped by user');
      broadcastList();
    });

    // Sharer allows a specific colleague (after a request, or as a help invite)
    const grantTo = (viewerId, invite) => {
      const me = presence.get(socket.id);
      const viewerSocket = nsp.sockets.get(viewerId);
      if (!me?.sharing || !canList(viewerSocket, socket.id, me)) {
        return socket.emit('screen:error', { message: 'Could not give access to that person' });
      }
      if (!grants.has(socket.id)) grants.set(socket.id, new Set());
      grants.get(socket.id).add(viewerId);
      nsp.to(viewerId).emit(invite ? 'share:invited' : 'share:granted', {
        socketId: socket.id,
        username: me.username,
      });
      audit(
        org,
        user,
        invite ? 'Screen Help Invite' : 'Screen Access Granted',
        `${user.username} ${invite ? 'invited' : 'allowed'} ${viewerSocket.user.username} to view their screen`,
        me.centreId
      );
      broadcastList();
    };

    socket.on('share:grant', ({ viewerId } = {}) => grantTo(viewerId, false));
    socket.on('share:invite', ({ socketId } = {}) => grantTo(socketId, true));

    // Sharer removes one colleague (admins can't be removed this way; stop sharing instead)
    socket.on('share:revoke', ({ viewerId } = {}) => {
      const me = presence.get(socket.id);
      if (!me) return;
      grants.get(socket.id)?.delete(viewerId);
      if (pairs.get(viewerId)?.delete(socket.id)) {
        nsp.to(viewerId).emit('share:ended', { socketId: socket.id, reason: 'removed' });
      }
      const name = nsp.sockets.get(viewerId)?.user?.username || 'a colleague';
      audit(org, user, 'Screen Access Removed', `${user.username} removed ${name} from their screen`, me.centreId);
      broadcastList();
    });

    // ---------------- viewer events ----------------
    socket.on('share:ask', ({ socketId } = {}) => {
      const target = presence.get(socketId);
      if (!canList(socket, socketId, target)) {
        return socket.emit('screen:error', { message: 'You are not allowed to request this screen' });
      }
      nsp.to(socketId).emit('share:asked', {
        from: user.username,
        role: user.role,
        fromSocketId: socket.id,
      });
      audit(org, user, 'Screen Share Requested', `${user.username} asked ${target.username} to share their screen`, target.centreId);
    });

    socket.on('view:join', ({ socketId, quality = 'thumb' } = {}) => {
      const target = presence.get(socketId);
      if (!target?.sharing || !canWatch(socket, socketId, target)) {
        return socket.emit('screen:error', { message: 'This screen is not available', socketId });
      }
      if (!pairs.has(socket.id)) pairs.set(socket.id, new Set());
      const mine = pairs.get(socket.id);
      if (mine.has(socketId)) return;
      mine.add(socketId);
      nsp.to(socketId).emit('view:new', {
        viewerId: socket.id,
        viewerName: user.username,
        viewerRole: user.role,
        quality: QUALITY_VALUES.includes(quality) ? quality : 'thumb',
      });
      audit(org, user, 'Screen View Started', `${user.username} started viewing ${target.username}'s screen`, target.centreId);
    });

    socket.on('view:quality', ({ socketId, quality } = {}) => {
      if (!pairs.get(socket.id)?.has(socketId) || !QUALITY_VALUES.includes(quality)) return;
      nsp.to(socketId).emit('view:quality', { viewerId: socket.id, quality });
    });

    socket.on('view:leave', ({ socketId } = {}) => {
      if (pairs.get(socket.id)?.delete(socketId)) {
        nsp.to(socketId).emit('view:left', { viewerId: socket.id });
      }
    });

    // ---------------- WebRTC relay (only between paired sockets) ----------------
    socket.on('signal', ({ to, data } = {}) => {
      if (!to || !data || !isPaired(socket.id, to)) return;
      nsp.to(to).emit('signal', { from: socket.id, data });
    });

    socket.on('disconnect', () => {
      // as a viewer
      for (const sharerId of pairs.get(socket.id) || []) {
        nsp.to(sharerId).emit('view:left', { viewerId: socket.id });
      }
      pairs.delete(socket.id);
      for (const set of grants.values()) set.delete(socket.id);
      // as a sharer
      endShare('disconnected / tab closed');
      presence.delete(socket.id);
      broadcastList();
    });
  });

  console.log('screenShare.js: /screen namespace ready');
  return nsp;
}
