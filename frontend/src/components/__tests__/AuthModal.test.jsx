import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import AuthModal from '../AuthModal';
import { AuthAPI } from '../../api';

// Mock the API layer to prevent actual network requests
vi.mock('../../api', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    AuthAPI: {
      login: vi.fn(),
      register: vi.fn(),
      requestOtp: vi.fn(),
      resendOtp: vi.fn(),
      verifyOtp: vi.fn(),
    }
  };
});

// Mock framer-motion to avoid animation delays in tests
vi.mock('framer-motion', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    AnimatePresence: ({ children }) => <>{children}</>,
    motion: {
      span: actual.motion.span,
      path: actual.motion.path,
      div: React.forwardRef(({ children, initial, animate, transition, exit, variants, ...props }, ref) => <div ref={ref} {...props}>{children}</div>),
      button: React.forwardRef(({ children, initial, animate, transition, ...props }, ref) => <button ref={ref} {...props}>{children}</button>),
      h2: React.forwardRef(({ children, initial, animate, transition, ...props }, ref) => <h2 ref={ref} {...props}>{children}</h2>),
    }
  };
});

// Mock UI components that use canvas or complex animations
vi.mock('../ui/Globe', () => ({
  default: () => <div data-testid="globe-mock">Globe</div>
}));

vi.mock('../core/text-loop', () => ({
  TextLoop: ({ children }) => <div data-testid="text-loop-mock">{children}</div>
}));

describe('AuthModal Component', () => {
  const mockOnClose = vi.fn();
  const mockOnAuthSuccess = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => vi.useRealTimers());

  it('submits only once while a request is in flight', async () => {
    let complete;
    AuthAPI.login.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const { container } = render(<AuthModal isOpen onClose={mockOnClose} onAuthSuccess={mockOnAuthSuccess} />);
    const form = container.querySelector('form');
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(AuthAPI.login).toHaveBeenCalledTimes(1);
    await act(async () => complete({ user: { id: 'test' } }));
  });

  it('opens the authenticator input after an MFA challenge and includes its code on retry', async () => {
    AuthAPI.login.mockRejectedValueOnce(new Error('Enter a fresh authenticator code or an unused recovery code'));
    const { container } = render(<AuthModal isOpen onClose={mockOnClose} onAuthSuccess={mockOnAuthSuccess} />);
    fireEvent.change(screen.getByPlaceholderText(/Enter your username or email/i), { target: { value: 'rider@example.com' } });
    fireEvent.change(screen.getByPlaceholderText(/Enter your password/i), { target: { value: 'Password123!' } });
    await act(async () => fireEvent.submit(container.querySelector('form')));
    expect(container.querySelector('details')).toHaveAttribute('open');
    fireEvent.change(screen.getByLabelText(/Authenticator or recovery code/), { target: { value: '123456' } });
    AuthAPI.login.mockResolvedValueOnce({ user: { id: 'rider' } });
    await act(async () => fireEvent.submit(container.querySelector('form')));
    expect(AuthAPI.login).toHaveBeenLastCalledWith('rider@example.com', 'Password123!', '123456');
  });

  it('waits before resending and clears the superseded code after resend', async () => {
    vi.useFakeTimers();
    AuthAPI.register.mockResolvedValueOnce({ message: 'OTP queued' });
    AuthAPI.resendOtp.mockResolvedValueOnce({ message: 'New OTP queued' });
    const { container } = render(<AuthModal isOpen onClose={mockOnClose} onAuthSuccess={mockOnAuthSuccess} />);
    fireEvent.click(screen.getByText('Register Now'));
    fireEvent.change(screen.getByLabelText('Full Name'), { target: { value: " José D'Souza " } });
    fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'simple' } });
    await act(async () => fireEvent.submit(container.querySelector('form')));
    expect(AuthAPI.register).toHaveBeenCalledWith(expect.objectContaining({ full_name: "José D'Souza" }));
    expect(screen.getByRole('button', { name: /Resend OTP in 60s/ })).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('------'), { target: { value: '123456' } });
    for (let i = 0; i < 60; i++) await act(async () => vi.advanceTimersByTime(1000));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Resend OTP' })));
    expect(AuthAPI.resendOtp).toHaveBeenCalledTimes(1);
    expect(screen.getByPlaceholderText('------')).toHaveValue('');
    expect(screen.getByText(/New OTP queued/)).toBeInTheDocument();
  });

  it('renders modal with hidden style when isOpen is false', () => {
    const { container } = render(
      <AuthModal isOpen={false} onClose={mockOnClose} onAuthSuccess={mockOnAuthSuccess} />
    );
    expect(container.firstChild).toHaveStyle('opacity: 0');
  });

  it('renders login form by default when isOpen is true', () => {
    render(<AuthModal isOpen={true} onClose={mockOnClose} onAuthSuccess={mockOnAuthSuccess} />);
    
    // Check if Globe and Text are rendered
    expect(screen.getByText(/world./i)).toBeInTheDocument();
    
    // Check if email and password fields exist
    expect(screen.getByPlaceholderText(/Enter your username or email/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Enter your password/i)).toBeInTheDocument();
    
    // Check if "Sign In" button exists
    expect(screen.getByRole('button', { name: /Login to RiderSync/i })).toBeInTheDocument();
  });

  it('switches to register mode when clicked', () => {
    render(<AuthModal isOpen={true} onClose={mockOnClose} onAuthSuccess={mockOnAuthSuccess} />);
    
    const registerNowBtn = screen.getByText('Register Now');
    fireEvent.click(registerNowBtn);

    // After switching, the button should say "Create Rider Account"
    expect(screen.getByRole('button', { name: /Create Rider Account/i })).toBeInTheDocument();
  });

  it('submits login form successfully and calls onAuthSuccess', async () => {
    const mockUser = { id: 1, email: 'test@example.com' };
    AuthAPI.login.mockResolvedValueOnce({ user: mockUser });

    render(<AuthModal isOpen={true} onClose={mockOnClose} onAuthSuccess={mockOnAuthSuccess} />);

    // Fill in email and password
    fireEvent.change(screen.getByPlaceholderText(/Enter your username or email/i), { target: { value: 'test@example.com' } });
    fireEvent.change(screen.getByPlaceholderText(/Enter your password/i), { target: { value: 'password123' } });

    // Submit form
    fireEvent.click(screen.getByRole('button', { name: /Login to RiderSync/i }));

    // Assert API call
    await waitFor(() => {
      expect(AuthAPI.login).toHaveBeenCalledWith('test@example.com', 'password123', '');
    });

    // Assert success callback
    expect(mockOnAuthSuccess).toHaveBeenCalledWith(mockUser);
  });

  it('dismisses only a press that starts and ends on the backdrop', () => {
    render(<AuthModal isOpen={true} onClose={mockOnClose} onAuthSuccess={mockOnAuthSuccess} />);
    const dialog = screen.getByRole('dialog', { name: 'RiderSync account' });
    const backdrop = dialog.parentElement;
    // Validation can move the form between pointer-down and pointer-up.
    fireEvent.pointerDown(screen.getByRole('button', { name: /Login to RiderSync/i }));
    fireEvent.click(backdrop);
    expect(mockOnClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(backdrop);
    fireEvent.pointerCancel(backdrop);
    fireEvent.click(backdrop);
    expect(mockOnClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(backdrop);
    fireEvent.click(backdrop);
    expect(mockOnClose).toHaveBeenCalledOnce();
  });

  it('displays error message on login failure', async () => {
    AuthAPI.login.mockRejectedValueOnce(new Error('Invalid credentials'));

    render(<AuthModal isOpen={true} onClose={mockOnClose} onAuthSuccess={mockOnAuthSuccess} />);

    fireEvent.change(screen.getByPlaceholderText(/Enter your username or email/i), { target: { value: 'wrong@example.com' } });
    fireEvent.change(screen.getByPlaceholderText(/Enter your password/i), { target: { value: 'wrongpass' } });
    fireEvent.click(screen.getByRole('button', { name: /Login to RiderSync/i }));

    await waitFor(() => {
      expect(screen.getByText(/Invalid credentials/i)).toBeInTheDocument();
    });

    expect(mockOnAuthSuccess).not.toHaveBeenCalled();
  });
});
