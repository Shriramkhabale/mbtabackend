const test = require('node:test');
const assert = require('node:assert/strict');

const SupportTicket = require('../models/SupportTicket');
const {
  SUPPORT_CATEGORIES,
  CATEGORY_ISSUE_TYPES,
  validateTicketInput,
  ALLOWED_EXTENSIONS,
  MAX_FILE_SIZE
} = require('./supportTicketRoutes');

test('Support Ticket Validation & Categories Suite', async (t) => {
  await t.test('Defines all 9 required issue categories', () => {
    const expected = [
      'Wallet / Payment',
      'Recharge / BBPS',
      'AEPS / DMT',
      'Travel Booking',
      'PAN / Government Services',
      'KYC / Profile',
      'Login / Account',
      'Technical / Website',
      'Other (General Issue)'
    ];

    assert.equal(SUPPORT_CATEGORIES.length, 9);
    for (const cat of expected) {
      assert.ok(SUPPORT_CATEGORIES.includes(cat), `Missing expected category: ${cat}`);
      assert.ok(Array.isArray(CATEGORY_ISSUE_TYPES[cat]), `Missing issue types for category: ${cat}`);
      assert.ok(CATEGORY_ISSUE_TYPES[cat].length > 0, `Issue types should not be empty for: ${cat}`);
    }
  });

  await t.test('Enforces allowed file extensions and 5 MB file size limit', () => {
    assert.deepEqual(ALLOWED_EXTENSIONS, ['.jpg', '.jpeg', '.png', '.pdf']);
    assert.equal(MAX_FILE_SIZE, 5 * 1024 * 1024);
  });

  await t.test('validateTicketInput requires all mandatory fields', () => {
    assert.match(
      validateTicketInput({ category: '', issueType: 'X', subject: 'S', description: 'D', confirmed: true }) || '',
      /Category is required/
    );

    assert.match(
      validateTicketInput({ category: 'Wallet / Payment', issueType: '', subject: 'S', description: 'D', confirmed: true }) || '',
      /Issue Type is required/
    );

    assert.match(
      validateTicketInput({ category: 'Wallet / Payment', issueType: 'X', subject: '', description: 'D', confirmed: true }) || '',
      /Subject is required/
    );

    assert.match(
      validateTicketInput({ category: 'Wallet / Payment', issueType: 'X', subject: 'S', description: '', confirmed: true }) || '',
      /Describe Your Issue is required/
    );

    assert.match(
      validateTicketInput({ category: 'Wallet / Payment', issueType: 'X', subject: 'S', description: 'D', confirmed: false }) || '',
      /confirm that the details provided are correct/
    );
  });

  await t.test('validateTicketInput rejects description longer than 1000 characters', () => {
    const longDesc = 'A'.repeat(1001);
    const err = validateTicketInput({
      category: 'Wallet / Payment',
      issueType: 'Payment Debited but Wallet Not Credited',
      subject: 'Valid Subject',
      description: longDesc,
      confirmed: true
    });
    assert.match(err || '', /cannot exceed 1000 characters/);
  });

  await t.test('validateTicketInput accepts valid input', () => {
    const err = validateTicketInput({
      category: 'Wallet / Payment',
      issueType: 'Payment Debited but Wallet Not Credited',
      subject: 'Amount debited via UPI but wallet not updated',
      description: 'Transaction done on 25-11-2026 at 11:30 AM. UTR 123456789012.',
      priority: 'High',
      confirmed: true
    });
    assert.equal(err, null);
  });

  await t.test('SupportTicket Mongoose Schema validates valid document', async () => {
    const ticket = new SupportTicket({
      ticketId: 'TKT-20261125-0001',
      userId: 'MBTAR000010101',
      retailerId: 'MBTAR000010101',
      category: 'Wallet / Payment',
      issueType: 'Payment Debited but Wallet Not Credited',
      subject: 'Test Subject',
      description: 'Test Description',
      priority: 'Normal',
      status: 'Open'
    });

    const error = ticket.validateSync();
    assert.equal(error, undefined);
  });

  await t.test('SupportTicket Mongoose Schema rejects invalid priority or status enum', async () => {
    const badTicket = new SupportTicket({
      ticketId: 'TKT-20261125-0002',
      userId: 'MBTAR000010101',
      retailerId: 'MBTAR000010101',
      category: 'Wallet / Payment',
      issueType: 'Payment Debited but Wallet Not Credited',
      subject: 'Test Subject',
      description: 'Test Description',
      priority: 'InvalidPriority',
      status: 'InvalidStatus'
    });

    const error = badTicket.validateSync();
    assert.ok(error && error.errors.priority);
    assert.ok(error && error.errors.status);
  });
});
