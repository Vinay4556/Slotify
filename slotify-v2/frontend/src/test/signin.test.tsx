import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { installFetch, meReply, Route } from './server';

let stop: (() => void) | null = null;
afterEach(() => { cleanup(); stop?.(); stop = null; });

const base = (routes: Route[]) => { const s = installFetch(routes); stop = s.restore; return s; };

describe('signing in', () => {
  it('shows the sign-in page when nobody is signed in', async () => {
    base([{ method: 'GET', path: '/api/auth/me', reply: () => ({ status: 401, error: { code: 'UNAUTHENTICATED', message: 'Sign in first' } }) }]);
    render(<App />);
    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInTheDocument();
    const universityLogos = screen.getAllByAltText(/kle technological university/i);
    expect(universityLogos).toHaveLength(2);
    universityLogos.forEach(logo => expect(logo).toHaveAttribute('src', '/assets/kle-tech-horizontal-transparent.png'));
    expect(screen.getByRole('heading', { name: 'Welcome to KLE Technological University' })).toBeInTheDocument();
    expect(document.querySelector('.auth-screen')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Secure university access' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Choose account type' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /administrator/i })).toHaveAttribute('value', 'COORDINATOR');
    expect(screen.getByRole('radio', { name: /coordinator/i })).toHaveAttribute('value', 'ADMIN');
    expect(screen.getByRole('radio', { name: /faculty/i })).toBeInTheDocument();
    const password = screen.getByLabelText(/^password$/i);
    expect(password).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('submits the selected login mode and rejects credentials for a different backend role', async () => {
    const server = base([
      { method: 'GET', path: '/api/auth/me', reply: () => ({ status: 401, error: { code: 'UNAUTHENTICATED', message: 'Sign in first' } }) },
      { method: 'POST', path: '/api/auth/login', reply: () => ({ data: { user: meReply({ role: 'ADMIN' }).user } }) },
      { method: 'POST', path: '/api/auth/logout', reply: () => ({ data: null }) },
    ]);
    render(<App />);
    await userEvent.click(await screen.findByRole('radio', { name: /administrator/i }));
    await userEvent.type(screen.getByLabelText(/username or roll number/i), 'account');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'password123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in as Administrator' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/not authorized for administrator sign-in/i);
    expect(server.calls.find(call => call.method === 'POST' && call.url === '/api/auth/login')?.body).toEqual({ username: 'account', password: 'password123' });
    expect(server.calls.some(call => call.method === 'POST' && call.url === '/api/auth/logout')).toBe(true);
    expect(screen.queryByRole('navigation', { name: 'Application navigation' })).not.toBeInTheDocument();
  });

  it('shows the message from the server when the password is wrong', async () => {
    base([
      { method: 'GET', path: '/api/auth/me', reply: () => ({ status: 401, error: { code: 'UNAUTHENTICATED', message: 'Sign in first' } }) },
      { method: 'POST', path: '/api/auth/login', reply: () => ({ status: 401, error: { code: 'INVALID_CREDENTIALS', message: 'Username or password is incorrect' } }) },
    ]);
    render(<App />);
    await userEvent.type(await screen.findByLabelText(/username or roll number/i), 'someone');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'wrongpassword');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/incorrect/i);
  });

  it('offers activation when the account has no password yet, and refuses mismatched passwords', async () => {
    let activated = false;
    base([
      { method: 'GET', path: '/api/auth/me', reply: () => (activated ? { data: meReply({ role: 'STUDENT' }) } : { status: 401, error: { code: 'UNAUTHENTICATED', message: 'Sign in first' } }) },
      { method: 'POST', path: '/api/auth/login', reply: () => (activated ? { data: { user: meReply({ role: 'STUDENT' }).user } }
        : { status: 403, error: { code: 'ACTIVATION_REQUIRED', message: 'This account has not been activated yet.' } }) },
      { method: 'POST', path: '/api/auth/activate', reply: () => { activated = true; return { data: { user: meReply({ role: 'STUDENT' }).user } }; } },
      { method: 'GET', path: /\/api\/notifications/, reply: () => ({ data: [] }) },
    ]);
    render(<App />);
    await userEvent.type(await screen.findByLabelText(/username or roll number/i), 'TESTCS2601');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'anything123');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByLabelText(/choose a password/i)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/choose a password/i), 'MyPassword2026');
    await userEvent.type(screen.getByLabelText(/repeat the password/i), 'Different2026');
    await userEvent.click(screen.getByRole('button', { name: /activate and sign in/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/do not match/i);
    await userEvent.clear(screen.getByLabelText(/repeat the password/i));
    await userEvent.type(screen.getByLabelText(/repeat the password/i), 'MyPassword2026');
    await userEvent.click(screen.getByRole('button', { name: /activate and sign in/i }));
    await waitFor(() => expect(screen.getByText(/welcome/i)).toBeInTheDocument());
  });

  it('asks for a new password first when a temporary password was used', async () => {
    base([
      { method: 'GET', path: '/api/auth/me', reply: () => ({ data: meReply({ must_change_password: true }) }) },
    ]);
    render(<App />);
    expect(await screen.findByRole('heading', { name: /change your password/i })).toBeInTheDocument();
    expect(screen.getByText(/temporary password/i)).toBeInTheDocument();
  });
});
