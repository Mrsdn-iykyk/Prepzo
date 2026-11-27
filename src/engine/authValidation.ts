export interface PasswordValidationInput {
  mode: 'login' | 'register' | 'reset';
  password: string;
  confirmPassword?: string;
}

export interface PasswordValidationResult {
  valid: boolean;
  error: string | null;
}

export function validateAuthPasswords(
  input: PasswordValidationInput
): PasswordValidationResult {
  const { mode, password, confirmPassword = '' } = input;

  if (mode === 'login') {
    if (!password) {
      return { valid: false, error: 'Please enter your password.' };
    }
    return { valid: true, error: null };
  }

  if (password.length < 8) {
    return {
      valid: false,
      error: 'Password must be at least 8 characters long.',
    };
  }

  if (password !== confirmPassword) {
    return {
      valid: false,
      error: 'Passwords do not match. Please enter the same password in Confirm password.',
    };
  }

  return { valid: true, error: null };
}
