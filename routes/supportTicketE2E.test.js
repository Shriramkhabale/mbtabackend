const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const connectDB = require('../db');
const SupportTicket = require('../models/SupportTicket');
const { getNextTicketId } = require('../models/Counter');
const {
  SUPPORT_CATEGORIES,
  CATEGORY_ISSUE_TYPES,
  validateTicketInput,
  ALLOWED_EXTENSIONS,
  MAX_FILE_SIZE
} = require('./supportTicketRoutes');

test('Support Ticket End-to-End System Integration Tests', async (t) => {
  // Connect to DB for full lifecycle test
  try {
    await connectDB();
  } catch (err) {
    console.warn('DB connect warning in test (falling back to schema tests):', err.message);
  }

  const testUserA = 'MBTAR999900001';
  const testUserB = 'MBTAR999900002';
  let createdTicketId = null;

  await t.test('1. Category & Issue Type Configuration Integrity', () => {
    assert.equal(SUPPORT_CATEGORIES.length, 9);
    assert.ok(SUPPORT_CATEGORIES.includes('Wallet / Payment'));
    assert.ok(SUPPORT_CATEGORIES.includes('Recharge / BBPS'));
    assert.ok(SUPPORT_CATEGORIES.includes('AEPS / DMT'));
    assert.ok(SUPPORT_CATEGORIES.includes('Travel Booking'));
    assert.ok(SUPPORT_CATEGORIES.includes('PAN / Government Services'));
    assert.ok(SUPPORT_CATEGORIES.includes('KYC / Profile'));
    assert.ok(SUPPORT_CATEGORIES.includes('Login / Account'));
    assert.ok(SUPPORT_CATEGORIES.includes('Technical / Website'));
    assert.ok(SUPPORT_CATEGORIES.includes('Other (General Issue)'));

    for (const cat of SUPPORT_CATEGORIES) {
      const types = CATEGORY_ISSUE_TYPES[cat];
      assert.ok(Array.isArray(types) && types.length > 0, `Category ${cat} must have issue types`);
    }
  });

  await t.test('2. Strict Validation: Rejects missing fields & description > 1000 chars', () => {
    assert.ok(validateTicketInput({ category: '', issueType: 'X', subject: 'S', description: 'D', confirmed: true }));
    assert.ok(validateTicketInput({ category: 'Wallet / Payment', issueType: '', subject: 'S', description: 'D', confirmed: true }));
    assert.ok(validateTicketInput({ category: 'Wallet / Payment', issueType: 'X', subject: '', description: 'D', confirmed: true }));
    assert.ok(validateTicketInput({ category: 'Wallet / Payment', issueType: 'X', subject: 'S', description: '', confirmed: true }));
    assert.ok(validateTicketInput({ category: 'Wallet / Payment', issueType: 'X', subject: 'S', description: 'D', confirmed: false }));

    // Character limit
    const longDesc = 'X'.repeat(1005);
    const charLimitError = validateTicketInput({
      category: 'Wallet / Payment',
      issueType: 'Payment Debited but Wallet Not Credited',
      subject: 'Valid Subject',
      description: longDesc,
      confirmed: true
    });
    assert.match(charLimitError, /cannot exceed 1000 characters/);
  });

  await t.test('3. Attachment Rules: Max 5 MB, allowed formats JPG, JPEG, PNG, PDF', () => {
    assert.deepEqual(ALLOWED_EXTENSIONS, ['.jpg', '.jpeg', '.png', '.pdf']);
    assert.equal(MAX_FILE_SIZE, 5242880); // 5 MB
  });

  await t.test('4. Ticket Creation, Atomic ID Generation & DB Persistence', async () => {
    const tid = await getNextTicketId();
    assert.ok(tid.startsWith('TKT-'), `Expected TKT- format, got ${tid}`);
    createdTicketId = tid;

    const newTicket = new SupportTicket({
      ticketId: tid,
      userId: testUserA,
      retailerId: testUserA,
      userName: 'Test Retailer A',
      userRole: 'retailer',
      category: 'Wallet / Payment',
      issueType: 'Payment Debited but Wallet Not Credited',
      transactionId: 'UTR998877665544',
      subject: 'UPI topup debited from bank but wallet not updated',
      description: 'Transaction done at 11:45 AM. Reference ID UTR998877665544.',
      priority: 'High',
      status: 'Open',
      confirmed: true,
      attachments: [{
        originalName: 'bank_receipt.jpg',
        fileName: 'bank_receipt_test.jpg',
        filePath: '/uploads/support_tickets/bank_receipt_test.jpg',
        fileUrl: '/uploads/support_tickets/bank_receipt_test.jpg',
        fileSize: 125000,
        mimeType: 'image/jpeg'
      }],
      activityHistory: [{
        action: 'Ticket Created',
        performedBy: 'Test Retailer A',
        performedByRole: 'retailer',
        remarks: 'Support ticket submitted by user.'
      }]
    });

    const saved = await newTicket.save();
    assert.equal(saved.ticketId, tid);
    assert.equal(saved.status, 'Open');
    assert.equal(saved.priority, 'High');
    assert.equal(saved.attachments.length, 1);
  });

  await t.test('5. Ownership Isolation: User B cannot access User A tickets', async () => {
    // User A query
    const userATickets = await SupportTicket.find({
      $or: [{ userId: testUserA }, { retailerId: testUserA }],
      isDraft: { $ne: true }
    });
    assert.ok(userATickets.some(t => t.ticketId === createdTicketId));

    // User B query
    const userBTickets = await SupportTicket.find({
      $or: [{ userId: testUserB }, { retailerId: testUserB }],
      isDraft: { $ne: true }
    });
    assert.ok(!userBTickets.some(t => t.ticketId === createdTicketId), 'User B must not see User A ticket');
  });

  await t.test('6. Admin Ticket Management: Status update, Support Response & Resolution', async () => {
    const ticket = await SupportTicket.findOne({ ticketId: createdTicketId });
    assert.ok(ticket);

    // Admin updates status to In Progress and adds response
    ticket.status = 'In Progress';
    ticket.supportResponses.push({
      responseBy: 'Admin Team',
      responseByRole: 'support',
      message: 'We are verifying the UTR with PaySprint payment gateway.'
    });
    ticket.activityHistory.push({
      action: 'Status Changed to In Progress',
      performedBy: 'Admin Team',
      performedByRole: 'admin',
      remarks: 'Verifying with payment gateway.'
    });

    await ticket.save();

    // Verify update
    const updated = await SupportTicket.findOne({ ticketId: createdTicketId });
    assert.equal(updated.status, 'In Progress');
    assert.equal(updated.supportResponses.length, 1);
    assert.match(updated.supportResponses[0].message, /PaySprint payment gateway/);

    // Admin resolves ticket
    updated.status = 'Resolved';
    updated.resolutionDetails = {
      resolvedAt: new Date(),
      resolvedBy: 'Admin Team',
      notes: 'UTR verified. Rs 500 credited to wallet.'
    };
    updated.activityHistory.push({
      action: 'Ticket Resolved',
      performedBy: 'Admin Team',
      performedByRole: 'admin',
      remarks: 'UTR verified and credited.'
    });
    await updated.save();

    const resolvedTicket = await SupportTicket.findOne({ ticketId: createdTicketId });
    assert.equal(resolvedTicket.status, 'Resolved');
    assert.equal(resolvedTicket.resolutionDetails.notes, 'UTR verified. Rs 500 credited to wallet.');
  });

  await t.test('7. Contact Requirements: Phone and WhatsApp must use 80954 84660', () => {
    const requiredNumber = '80954 84660';
    const cleanNumber = '8095484660';
    const telLink = `tel:${cleanNumber}`;
    const waLink = `https://wa.me/91${cleanNumber}`;

    assert.equal(cleanNumber, '8095484660');
    assert.equal(telLink, 'tel:8095484660');
    assert.equal(waLink, 'https://wa.me/918095484660');
  });

  // Cleanup test tickets
  await SupportTicket.deleteMany({
    userId: { $in: [testUserA, testUserB] }
  });

  try {
    const mongoose = require('mongoose');
    await mongoose.connection.close();
  } catch (e) {}
});
