import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { auth } from './lib/firebase';
import { getUserProfile, normalizeReferralCode } from './lib/firestoreService';
import { ModelId, UserProfile } from './types/huglies';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { SignUpFlow } from './components/SignUpFlow';
import { Workspace } from './components/Workspace';

type AppRoute = 'landing' | 'signup' | 'workspace';

function readInitialReferralCode(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('ref');
    if (fromUrl) {
      const normalized = normalizeReferralCode(fromUrl);
      if (normalized.length >= 6) {
        sessionStorage.setItem('huglies_referral_code', normalized);
        return normalized;
      }
    }
    return sessionStorage.getItem('huglies_referral_code') || '';
  } catch {
    return '';
  }
}

function HugliesRoot() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [route, setRoute] = useState<AppRoute>('landing');

  const [selectedModel, setSelectedModel] = useState<ModelId>('huglies-1.6-elite');
  const [pendingPrompt, setPendingPrompt] = useState<string | undefined>(undefined);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [initialProjectId, setInitialProjectId] = useState<string | undefined>(undefined);
  const [incomingReferralCode] = useState<string>(() => readInitialReferralCode());

  const loadProfile = useCallback(async (user: User | null) => {
    if (!user) {
      setProfile(null);
      return null;
    }
    const fetched = await getUserProfile(user.uid);
    setProfile(fetched);
    if (fetched?.defaultModel) {
      setSelectedModel(fetched.defaultModel);
    }
    return fetched;
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        await loadProfile(user);
      } else {
        setProfile(null);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [loadProfile]);

  const handleLaunchSignUp = (prompt?: string) => {
    if (prompt) setPendingPrompt(prompt);
    setRoute('signup');
  };

  const handleEnterWorkspace = (prompt?: string) => {
    if (prompt) setPendingPrompt(prompt);
    if (!firebaseUser || !profile?.onboardingComplete) {
      setRoute('signup');
      return;
    }
    setRoute('workspace');
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setProfile(null);
    setRoute('landing');
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center">
        <p className="text-xs font-mono text-zinc-400">Initializing Huglies AI Code v.73...</p>
      </div>
    );
  }

  if (route === 'signup') {
    return (
      <SignUpFlow
        firebaseUser={firebaseUser}
        initialModel={selectedModel}
        pendingPrompt={pendingPrompt}
        incomingReferralCode={incomingReferralCode}
        onCancel={() => setRoute('landing')}
        onCompleted={async (createdProjectId) => {
          if (auth.currentUser) {
            await loadProfile(auth.currentUser);
          }
          if (createdProjectId) setInitialProjectId(createdProjectId);
          setRoute('workspace');
        }}
      />
    );
  }

  if (route === 'workspace' && firebaseUser && profile) {
    return (
      <Workspace
        uid={firebaseUser.uid}
        profile={profile}
        initialProjectId={initialProjectId}
        initialPrompt={pendingPrompt}
        initialFiles={pendingFiles}
        initialModel={selectedModel}
        incomingReferralCode={incomingReferralCode}
        onConsumeInitialPrompt={() => setPendingPrompt(undefined)}
        onConsumeInitialFiles={() => setPendingFiles([])}
        onSignOut={handleSignOut}
        onBackToLanding={() => setRoute('landing')}
        onRefreshProfile={async () => {
          if (auth.currentUser) await loadProfile(auth.currentUser);
        }}
      />
    );
  }

  return (
    <LandingPage
      selectedModel={selectedModel}
      onSelectModel={setSelectedModel}
      isAuthenticated={Boolean(firebaseUser && profile?.onboardingComplete)}
      pendingFiles={pendingFiles}
      onPendingFilesChange={setPendingFiles}
      onLaunchSignUp={handleLaunchSignUp}
      onEnterWorkspace={handleEnterWorkspace}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <HugliesRoot />
    </ErrorBoundary>
  );
}
