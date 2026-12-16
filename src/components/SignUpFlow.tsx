import React, { useState } from 'react';
import { signInWithPopup, User } from 'firebase/auth';
import { ArrowLeft, Check, Shield, Sparkles } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import {
  createProject,
  createUserProfile,
  getOrInitCreditWallet,
  getUserProfile,
  upsertAppCollection,
  addAppRecord,
} from '../lib/firestoreService';
import { ModelId } from '../types/huglies';
import { ModelSelector } from './ModelSelector';

interface SignUpFlowProps {
  firebaseUser: User | null;
  initialModel: ModelId;
  pendingPrompt?: string;
  incomingReferralCode?: string;
  onCancel: () => void;
  onCompleted: (projectId?: string) => void;
}

export const SignUpFlow: React.FC<SignUpFlowProps> = ({
  firebaseUser,
  initialModel,
  pendingPrompt,
  incomingReferralCode,
  onCancel,
  onCompleted,
}) => {
  const [step, setStep] = useState<'auth' | 'onboarding'>(firebaseUser ? 'onboarding' : 'auth');
  const [displayName, setDisplayName] = useState(firebaseUser?.displayName || '');
  const [workspaceHandle, setWorkspaceHandle] = useState(
    (firebaseUser?.email?.split('@')[0] || 'huglies_studio').replace(/[^a-zA-Z0-9_-]/g, '_')
  );
  const [defaultModel, setDefaultModel] = useState<ModelId>(initialModel);
  const [referralCode, setReferralCode] = useState(incomingReferralCode || '');
  const [cloudBackupEnabled, setCloudBackupEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleGoogleAuth = async () => {
    setError('');
    setBusy(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const u = cred.user;
      const existingProfile = await getUserProfile(u.uid);
      if (existingProfile?.onboardingComplete) {
        onCompleted();
        return;
      }
      if (!displayName) setDisplayName(u.displayName || u.email?.split('@')[0] || 'Builder');
      if (u.email) {
        setWorkspaceHandle(u.email.split('@')[0].replace(/[^a-zA-Z0-9_-]/g, '_'));
      }
      setStep('onboarding');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in was cancelled or failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user) {
      setStep('auth');
      return;
    }

    const cleanName = displayName.trim() || user.displayName || 'Builder';
    const cleanHandle =
      workspaceHandle.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'huglies_studio';

    setError('');
    setBusy(true);
    try {
      await createUserProfile({
        uid: user.uid,
        email: user.email || '',
        displayName: cleanName,
        photoUrl: user.photoURL || '',
        role: 'builder',
        workspaceHandle: cleanHandle,
        defaultModel,
        onboardingComplete: true,
        cloudBackupEnabled,
        lastBackupLabel: cloudBackupEnabled ? 'Auto-sync active' : 'Manual only',
      });

      await getOrInitCreditWallet(user.uid, cleanName, referralCode);

      const starterProject = await createProject(user.uid, {
        name: pendingPrompt ? pendingPrompt.slice(0, 48) : 'Obsidian Launchpad',
        description: pendingPrompt || 'Starter full-stack app wired with Real Data persistence.',
        selectedModel: defaultModel,
        activeMode: 'build',
      });

      const col = await upsertAppCollection(user.uid, starterProject.id, {
        name: 'launch_items',
        description: 'Live items persisted by the starter Obsidian Launchpad app.',
        fields: [
          { name: 'title', type: 'string' },
          { name: 'created', type: 'string' },
        ],
        configuredByAi: true,
      });

      await addAppRecord(user.uid, starterProject.id, col.id, {
        title: 'Configured Huglies AI Code v.73 Workspace',
        created: new Date().toLocaleDateString(),
      });

      onCompleted(starterProject.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete workspace setup.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-black text-white flex flex-col justify-between p-6">
      <div className="max-w-5xl w-full mx-auto flex items-center justify-between pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-2 text-xs text-zinc-400 hover:text-white transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Huglies AI Code v.73</span>
        </button>
        <span className="text-xs text-zinc-500">By Huglies Technologies</span>
      </div>

      <div className="max-w-lg w-full mx-auto border border-zinc-800 bg-zinc-950 rounded-2xl p-8 my-10">
        {step === 'auth' ? (
          <div>
            <p className="text-xs text-zinc-400 mb-2">Step 1 of 2 · Huglies Identity</p>
            <h1 className="font-display text-2xl font-bold text-white mb-2">
              Continue with Huglies Technologies
            </h1>
            <p className="text-sm text-zinc-400 mb-8 leading-relaxed">
              Sign in with your Huglies Technologies cloud account to unlock private project storage,
              AES-256 Secrets Vault, real app databases, live publishing, and cloud backups.
            </p>

            {pendingPrompt && (
              <div className="mb-6 p-3.5 rounded-lg border border-zinc-800 bg-black">
                <p className="text-xs text-zinc-500 mb-1">Queued Build Prompt</p>
                <p className="text-sm text-zinc-200 line-clamp-2">{pendingPrompt}</p>
              </div>
            )}

            {error && (
              <div className="mb-6 p-3 rounded-lg border border-red-900 bg-red-950/40 text-xs text-red-200">
                {error}
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={handleGoogleAuth}
              className="w-full py-3 px-4 bg-white text-black font-semibold text-sm rounded-lg hover:bg-zinc-200 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Connecting to Huglies Technologies...' : 'Continue with Huglies Technologies'}
            </button>

            <p className="mt-3 text-[11px] text-zinc-500 text-center">
              Protected by Huglies Technologies Cloud Identity &amp; Firebase Auth
            </p>

            <div className="mt-6 pt-6 border-t border-zinc-900 space-y-2.5 text-xs text-zinc-400">
              <div className="flex items-center gap-2.5">
                <Shield className="w-4 h-4 text-zinc-300 shrink-0" />
                <span>Isolated per-user Firestore rules &amp; encrypted Secrets Vault</span>
              </div>
              <div className="flex items-center gap-2.5">
                <Sparkles className="w-4 h-4 text-zinc-300 shrink-0" />
                <span>Access Jarvis 1.1 Flash (Hipe) &amp; Huglies AI 1.1–1.9 Max</span>
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCompleteOnboarding}>
            <p className="text-xs text-zinc-400 mb-2">Step 2 of 2 · Workspace Provisioning</p>
            <h1 className="font-display text-2xl font-bold text-white mb-2">
              Configure your builder profile
            </h1>
            <p className="text-sm text-zinc-400 mb-6">
              Set your default AI model and cloud backup preferences.
            </p>

            {error && (
              <div className="mb-5 p-3 rounded-lg border border-red-900 bg-red-950/40 text-xs text-red-200">
                {error}
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1.5">Display Name</label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your name"
                  className="w-full px-3.5 py-2.5 text-sm bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-1.5">Workspace Handle</label>
                <input
                  type="text"
                  required
                  value={workspaceHandle}
                  onChange={(e) => setWorkspaceHandle(e.target.value)}
                  placeholder="my_studio"
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-1.5">Default AI Model</label>
                <ModelSelector value={defaultModel} onChange={setDefaultModel} />
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-1.5">
                  Friend Referral Code <span className="text-zinc-600">(Optional)</span>
                </label>
                <input
                  type="text"
                  value={referralCode}
                  onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                  placeholder="Enter invite code if referred by a friend"
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
                />
                <p className="text-[11px] text-zinc-500 mt-1">
                  You start with 20 daily credits (resets every day). Using all 20 awards your friend +15 credits.
                </p>
              </div>

              <label className="flex items-start gap-3 p-3.5 rounded-lg border border-zinc-800 bg-black cursor-pointer">
                <input
                  type="checkbox"
                  checked={cloudBackupEnabled}
                  onChange={(e) => setCloudBackupEnabled(e.target.checked)}
                  className="mt-0.5 accent-white"
                />
                <div>
                  <span className="text-sm font-medium text-white block">
                    Enable Secure Cloud Backup
                  </span>
                  <span className="text-xs text-zinc-400">
                    Automatically snapshot workspace settings, project manifests, and vault index.
                  </span>
                </div>
              </label>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="mt-6 w-full py-3 px-4 bg-white text-black font-semibold text-sm rounded-lg hover:bg-zinc-200 transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>{busy ? 'Provisioning Workspace...' : 'Enter Huglies Workspace'}</span>
            </button>
          </form>
        )}
      </div>

      <div className="max-w-5xl w-full mx-auto text-center space-y-1.5 pb-2">
        <p className="text-xs text-zinc-300">
          &ldquo;In the beginning was the Word, and the Word was with God, and the Word was God.&rdquo;{' '}
          <span className="font-mono text-zinc-400">· John 1:1</span>
        </p>
        <p className="text-xs text-zinc-500">Huglies AI Code v.73 · Huglies Technologies</p>
      </div>
    </div>
  );
};
