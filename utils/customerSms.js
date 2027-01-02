/**
 * Customer OTP SMS Dispatcher
 * Leverages the existing Dove SMS Gateway (Expertskill Technology)
 */

function redactSmsDiagnostic(value, sensitiveValues) {
  let diagnostic = String(value || '').replace(/[\r\n\t]+/g, ' ').trim();
  for (const sensitiveValue of sensitiveValues.filter(Boolean)) {
    for (const variant of [sensitiveValue, encodeURIComponent(sensitiveValue)]) {
      diagnostic = diagnostic.split(variant).join('[redacted]');
    }
  }
  return diagnostic.slice(0, 240);
}

async function sendCustomerOtpSms(mobile, otp) {
  const otpCode = String(otp || '').trim();
  if (!/^\d{6}$/.test(otpCode)) {
    return { success: false, error: 'OTP must be a 6-digit code.' };
  }

  const digits = String(mobile || '').replace(/\D/g, '');
  const cleanMobile = digits.length === 12 && digits.startsWith('91')
    ? digits.slice(2)
    : digits.length === 11 && digits.startsWith('0')
      ? digits.slice(1)
      : digits;
  if (!/^\d{10}$/.test(cleanMobile)) {
    return { success: false, error: 'Invalid 10-digit mobile number.' };
  }

  const username = String(process.env.DOVE_SMS_USER || '').trim();
  const authkey = String(process.env.DOVE_SMS_KEY || '').trim();
  const senderId = String(process.env.DOVE_SMS_SENDER_ID || '').trim();
  if (!username || !authkey || !senderId) {
    return {
      success: false,
      code: 'NOT_CONFIGURED',
      error: 'Dove SMS gateway is not configured.'
    };
  }

  const params = new URLSearchParams({
    user: username,
    key: authkey,
    mobile: `+91${cleanMobile}`,
    message: `Your Verification Code for login is ${otpCode}. - Expertskill Technology.`,
    accusage: '1',
    senderid: senderId
  });
  const query = params.toString().replace(/\+/g, '%20');
  const url = `https://mobicomm.dove-sms.com//submitsms.jsp?${query}`;

  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const text = await response.text();
    const isSuccess = response.ok && /success/i.test(text);
    const error = isSuccess
      ? null
      : response.ok
        ? text || 'SMS provider did not confirm delivery.'
        : `SMS provider returned HTTP ${response.status}.`;
    const diagnostic = error
      ? redactSmsDiagnostic(error, [username, authkey, cleanMobile, `+91${cleanMobile}`, otpCode])
      : undefined;
    return {
      success: isSuccess,
      rawResponse: text,
      code: isSuccess ? undefined : 'DELIVERY_REJECTED',
      error,
      diagnostic
    };
  } catch (err) {
    const diagnostic = redactSmsDiagnostic(err.message, [
      username,
      authkey,
      cleanMobile,
      `+91${cleanMobile}`,
      otpCode
    ]);
    console.error('Dove SMS API Error:', diagnostic);
    return {
      success: false,
      code: 'DELIVERY_ERROR',
      error: err.message,
      diagnostic
    };
  }
}

module.exports = {
  sendCustomerOtpSms
};
