import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { AppLanguage } from '../types/launcher';

export const LANGUAGE_STORAGE_KEY = 'aetherplay_language_v1';

export function normalizeLanguage(raw: unknown): AppLanguage | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase();
  if (clean === 'fr' || clean.startsWith('fr-')) return 'fr';
  if (clean === 'en' || clean.startsWith('en-')) return 'en';
  return null;
}

export function getInitialLanguage(): AppLanguage {
  if (typeof window !== 'undefined') {
    try {
      const saved = normalizeLanguage(
        window.localStorage.getItem(LANGUAGE_STORAGE_KEY),
      );
      if (saved) return saved;
    } catch {
    }
    try {
      const navLang = normalizeLanguage(window.navigator?.language);
      if (navLang) return navLang;
    } catch {
    }
  }
  return 'en';
}

const FR_DICTIONARY: Record<string, string> = {
  // Common & Buttons
  Play: 'Jouer',
  Cancel: 'Annuler',
  Close: 'Fermer',
  Back: 'Retour',
  Done: 'Terminé',
  Confirm: 'Confirmer',
  Refresh: 'Actualiser',
  'Refreshing...': 'Actualisation...',
  Search: 'Rechercher',
  Options: 'Options',
  Remove: 'Retirer',
  Save: 'Enregistrer',
  'Save ID': 'Enregistrer l’ID',
  Add: 'Ajouter',
  Join: 'Rejoindre',
  Call: 'Appeler',
  Profile: 'Profil',
  Settings: 'Paramètres',
  Friends: 'Amis',
  Parties: 'Groupes',
  Requests: 'Demandes',
  News: 'Actualités',
  Select: 'Sélectionner',
  Open: 'Ouvrir',
  Activate: 'Activer',
  Dismiss: 'Fermer',
  ON: 'ACTIF',
  OFF: 'INACTIF',

  // Language Section
  'Language & Region': 'Langue et région',
  'Choose your preferred interface language for AetherPlay':
    'Choisissez la langue d’affichage souhaitée pour AetherPlay',
  English: 'English (Anglais)',
  French: 'Français',

  // Welcome Screen
  'Aether Account Selection': 'Sélection du compte Aether',
  "Who's using this controller?": 'Qui utilise cette manette ?',
  'Login Music': 'Musique d’accueil',
  'Reset login music': 'Réinitialiser la musique d’accueil',
  'Configure Supabase (.env) to enable Aether Accounts':
    'Configurez Supabase (.env) pour activer les comptes Aether',
  'Signing In...': 'Connexion...',
  'Add Aether Account': 'Ajouter un compte Aether',
  'Sign In or Register': 'Connexion ou inscription',
  'Aether Account Sign In': 'Connexion au compte Aether',
  'Create Aether Account': 'Créer un compte Aether',
  'Synced Aether Account with sequential #00001 tag':
    'Compte Aether synchronisé avec identifiant #00001',
  'Gamertag (Assigned sequential #00001 tag)':
    'Gamertag (identifiant #00001 attribué automatiquement)',
  'Choose a unique Gamertag...': 'Choisissez un Gamertag unique...',
  'Checking Gamertag availability...': 'Vérification de la disponibilité...',
  'Gamertag available': 'Gamertag disponible',
  Email: 'Adresse e-mail',
  Password: 'Mot de passe',
  'Already have an Aether Account?': 'Vous avez déjà un compte Aether ?',
  'Connecting...': 'Connexion...',
  'Sign In': 'Se connecter',
  'Review Terms & Continue': 'Lire les conditions et continuer',
  'Waiting for Confirmation': 'En attente de confirmation',
  'Remove from quick sign-in': 'Retirer de la connexion rapide',

  // Terms Modal
  'Terms of Use & Community Safety Policy':
    'Conditions d’utilisation et sécurité de la communauté',
  '1. Zero-Tolerance Child Safety & Anti-Grooming Policy':
    '1. Tolérance zéro pour la protection des mineurs',
  '2. Harassment, Illegal Content & Media Lockdown':
    '2. Harcèlement, contenus illicites et filtrage média',
  '3. 24-Hour Ephemeral Messaging & Privacy':
    '3. Messagerie éphémère 24 h et confidentialité',
  'I have read and agree to the Terms of Use & Safety Rules':
    'J’ai lu et j’accepte les conditions d’utilisation et règles de sécurité',
  'Toggle / Confirm': 'Basculer / Confirmer',
  'Accept & Create Account': 'Accepter et créer le compte',

  // Main App Header, Stage & Footer
  Title: 'Titre',
  Titles: 'Titres',
  'Quick Search & Add Game': 'Recherche rapide et ajout de jeu',
  'Quick Search Library': 'Rechercher dans la bibliothèque',
  'Scan Steam & Epic Games installed on Windows':
    'Analyser les jeux Steam et Epic installés sur Windows',
  'Scanning...': 'Analyse...',
  'Scan Installed Games': 'Analyser les jeux installés',
  'Add Game': 'Ajouter un jeu',
  'Gaming News Hub': 'Actualités Gaming',
  'Open Gaming News Hub': 'Ouvrir les actualités gaming',
  'Controller Tester & Guide': 'Testeur de manette et guide',
  'Open Settings': 'Ouvrir les paramètres',
  'Power & Exit': 'Alimentation et sortie',
  'Your Showcase Is Ready': 'Votre vitrine est prête',
  'Add Game (.exe)': 'Ajouter un jeu (.exe)',
  'Fetching...': 'Récupération...',
  'Refresh Artwork': 'Actualiser l’image',
  'Set Cover': 'Définir la jaquette',
  'hrs played': 'h jouées',
  Trophies: 'Trophées',
  '0 Trophies': '0 trophée',
  'Game Library Showcase': 'Vitrine de la bibliothèque de jeux',

  // Power Menu
  'Power & Session': 'Alimentation et session',
  'Switch active user or close AetherPlay cleanly':
    'Changer d’utilisateur actif ou quitter AetherPlay proprement',
  'Close AetherPlay (Exit to Windows)': 'Fermer AetherPlay (retour à Windows)',
  'Switch Aether Account': 'Changer de compte Aether',

  // Controller Prompt Bar
  Type: 'Saisir',
  Backspace: 'Effacer',
  Space: 'Espace',
  Choose: 'Choisir',
  Apply: 'Appliquer',
  'Prev Module': 'Module préc.',
  'Next Module': 'Module suiv.',
  'Adjust Slider': 'Ajuster le curseur',
  'Close Control Center': 'Fermer le centre de contrôle',
  Navigate: 'Naviguer',
  'Prev Tab': 'Onglet préc.',
  'Next Tab': 'Onglet suiv.',
  'Edit Text': 'Modifier le texte',
  'Adjust Value': 'Ajuster la valeur',
  'Prev Category': 'Catégorie préc.',
  'Next Category': 'Catégorie suiv.',
  'Toggle / Edit': 'Basculer / Modifier',
  'View Profile': 'Voir le profil',
  'Open / Chat': 'Ouvrir / Discuter',
  'Select Source': 'Choisir la source',
  'Header Nav': 'Nav. en-tête',
  'Back to Games': 'Retour aux jeux',
  Actions: 'Actions',
  'Search Games (.exe)': 'Rechercher un jeu (.exe)',
  Overlay: 'Overlay',
  'Wireless Controller Active': 'Manette sans fil active',
  'Keyboard & Controller Ready': 'Clavier et manette prêts',

  // Add Game & Game Options Modals
  'Search Games & .exe': 'Rechercher un jeu et .exe',
  'Search installed games by title or .exe path, or browse for a Windows executable':
    'Recherchez par titre ou chemin .exe, ou sélectionnez un exécutable Windows',
  'Search games or .exe path...': 'Rechercher un jeu ou un chemin .exe...',
  'Add Game (.exe Picker)': 'Ajouter un jeu (sélection .exe)',
  'Browse for any Windows .exe and fetch 2D cover art':
    'Parcourez un fichier .exe Windows et récupérez sa jaquette 2D',
  'Scanning Installed Games...': 'Analyse des jeux installés...',
  'Auto-detect Steam & Epic Games installed on Windows 11':
    'Détecter automatiquement les jeux Steam et Epic sur Windows 11',
  'Select / Jump': 'Sélectionner / Aller',
  'Steam Title': 'Jeu Steam',
  'Epic Games Title': 'Jeu Epic Games',
  'PC Executable': 'Exécutable PC',
  'Game Currently Running': 'Jeu en cours d’exécution',
  'Launch Game': 'Lancer le jeu',
  'Steam App ID (Optional)': 'ID d’application Steam (facultatif)',
  'Change Cover Image': 'Changer la jaquette',
  'Change Background Art': 'Changer l’image d’arrière-plan',
  'Fetching SteamGridDB Artwork...': 'Récupération SteamGridDB...',
  'Refresh Artwork (SteamGridDB)': 'Actualiser les visuels (SteamGridDB)',
  'Unpin from Top': 'Désépingler du haut',
  'Pin to Top': 'Épingler en haut',
  'Remove Game from Library': 'Retirer le jeu de la bibliothèque',
  'Confirm Remove': 'Confirmer la suppression',

  // Settings Sidebar
  'Console Settings': 'Paramètres de la console',
  Categories: 'Catégories',
  'General & Appearance': 'Général et apparence',
  'Themes, Display & Overlay': 'Thèmes, affichage et overlay',
  'Audio & Music': 'Audio et musique',
  'Volumes, SFX & .mp3 Tracks': 'Volumes, effets et pistes .mp3',
  'Controller & Haptics': 'Manette et vibrations',
  'Glyphs & Dual-Rumble': 'Icônes et retour haptique',
  'Account & Privacy': 'Compte et confidentialité',
  'Session, API Vault & Discord': 'Session, coffre API et Discord',
  'System & Updates': 'Système et mises à jour',
  'OTA Software & Startup': 'Mises à jour et démarrage',
  About: 'À propos',
  'Version & Independence': 'Version et mentions',
  'Dev & Safety': 'Dev et sécurité',
  'Moderation & Staff Tools': 'Modération et outils équipe',

  'Console Color Themes': 'Thèmes visuels de la console',
  'Switch lighting accents, waves backdrop, and harmonic chord palette':
    'Personnalisez les couleurs, les vagues animées et la palette sonore',
  'Dashboard Background Mode': 'Mode d’arrière-plan',
  'Dynamic Game Art only renders behind the carousel when selected':
    'L’illustration dynamique s’affiche uniquement derrière le carrousel',
  'Theme Waves & Particles': 'Vagues et particules du thème',
  'Dynamic Game Art': 'Illustration dynamique du jeu',
  'Custom Wallpaper Image': 'Image de fond personnalisée',
  'Custom Video (.mp4 / .webm)': 'Vidéo personnalisée (.mp4 / .webm)',
  'Upload Wallpaper Image': 'Importer une image de fond',
  'Upload Looping Video': 'Importer une vidéo en boucle',
  'Display & Notifications': 'Affichage et notifications',
  Borderless: 'Sans bordure',
  Fullscreen: 'Plein écran',
  Windowed: 'Fenêtré',
  'Target Windowed Resolution': 'Résolution cible en mode fenêtré',
  'V-Sync': 'Synchronisation verticale (V-Sync)',
  'Sync frames to native refresh rate (60Hz–240Hz+)':
    'Synchroniser sur la fréquence native (60 Hz–240 Hz+)',
  'Hardware Acceleration': 'Accélération matérielle',
  'Requires restart to apply': 'Redémarrage requis pour appliquer',
  'Do Not Disturb': 'Ne pas déranger',
  'Silence non-urgent popups and Windows toasts while gaming':
    'Masquer les notifications non urgentes en jeu',
  'Scan Steam and Epic Games manifests on Windows 11':
    'Analyser les bibliothèques Steam et Epic Games sur Windows 11',
  'Scanning Library...': 'Analyse de la bibliothèque...',
  'Control Center Overlay': 'Overlay du centre de contrôle',
  'Backdrop Blur': 'Flou d’arrière-plan',
  'Overlay Opacity': 'Opacité de l’overlay',
  'Overlay Accent': 'Couleur d’accentuation',
  'Global Keyboard Shortcut': 'Raccourci clavier global',
  'bottom Dock': 'Ancrage bas',
  'top Dock': 'Ancrage haut',
  'side Dock': 'Ancrage latéral',

  'UI Sound Effects': 'Effets sonores de l’interface',
  'Crisp spatial clicks, harmonic chimes, and notification tones':
    'Sons de navigation spatiaux, carillons et notifications',
  'Background Music': 'Musique d’arrière-plan',
  'Voice Call Noise Suppression': 'Réduction du bruit vocal',
  'Suppress fan hum, keyboard clicks, and room noise during Aether Voice calls':
    'Atténue le bruit des ventilateurs et du clavier pendant les appels',
  'Master Volume': 'Volume principal',
  'UI SFX Volume': 'Volume des effets',
  'Music Volume': 'Volume de la musique',
  'Pause Music': 'Mettre en pause',
  'Play Music': 'Lire la musique',
  'Upload Custom .mp3': 'Importer un .mp3',
  'Reset to Built-In Soundtrack': 'Musique par défaut',
  'Test UI Sound': 'Tester le son',
  'Stop Startup Preview': 'Arrêter l’aperçu',
  'Preview Startup Sound': 'Écouter le son d’accueil',
  'Choose Login Track': 'Choisir la musique d’accueil',
  'Use Built-In Startup Sound': 'Son d’accueil par défaut',

  'Connected Wireless / USB Controller': 'Manette sans fil / USB connectée',
  'Press any button on your controller to activate full navigation':
    'Appuyez sur un bouton de la manette pour activer la navigation',
  'Controller Dual-Rumble Vibration': 'Vibrations de la manette',
  'Tactile micro-pulses on carousel scrolling, confirmations, and notifications over USB & Bluetooth':
    'Impulsions tactiles lors de la navigation et des notifications (USB et Bluetooth)',
  'Pair / Calibrate Bluetooth Rumble': 'Appairer / calibrer la vibration Bluetooth',
  'Pairing Bluetooth HID...': 'Appairage Bluetooth HID...',
  'Test Controller Vibration': 'Tester la vibration',
  'Open Live Controller Tester': 'Ouvrir le testeur en direct',
  'Custom Controller Button Mapping': 'Configuration personnalisée des boutons',
  'Restore Defaults': 'Rétablir par défaut',
  'Swap Bindings': 'Échanger les touches',
  'Replace & Clear Other': 'Remplacer',
  Remap: 'Reconfigurer',
  'Listening...': 'Appuyez...',
  Required: 'Requis',

  'Encrypted API Vault & Steam Sync': 'Coffre API chiffré et synchro Steam',
  'Encrypted on disk with Windows DPAPI safeStorage':
    'Chiffré sur disque avec Windows DPAPI safeStorage',
  '1-Click Steam Account Link': 'Liaison Steam en 1 clic',
  'Auto-detects SteamID64 from Windows & captures your Web API key':
    'Détecte votre SteamID64 Windows et récupère la clé API Web',
  'Waiting for Steam...': 'En attente de Steam...',
  'Reconnect Steam': 'Reconnecter Steam',
  'Connect Steam Account': 'Connecter un compte Steam',
  'Steam Web API Key': 'Clé API Web Steam',
  'Default SteamID64 (17 digits)': 'SteamID64 par défaut (17 chiffres)',
  'Saving Keys...': 'Enregistrement...',
  'Save Encrypted Keys': 'Enregistrer les clés chiffrées',
  'Syncing Steam...': 'Synchronisation Steam...',
  'Sync Steam Trophies & Games': 'Synchroniser jeux et trophées Steam',

  'Discord Rich Presence': 'Discord Rich Presence',
  'Broadcast the game you are playing and elapsed session time to your Discord profile':
    'Affiche votre jeu en cours et la durée de session sur votre profil Discord',
  'Enable Discord Rich Presence': 'Activer Discord Rich Presence',
  'Connects directly to your running Discord desktop app over local IPC':
    'Se connecte directement à l’application Discord via IPC local',
  'Share Library Browsing': 'Afficher la navigation',
  'Show when browsing titles in AetherPlay':
    'Indiquer quand vous parcourez AetherPlay',
  'Show Elapsed Timer': 'Afficher le temps écoulé',
  'Display active session timer on Discord':
    'Afficher le compteur de session sur Discord',
  'Open Discord Developer Portal': 'Ouvrir le portail développeur Discord',
  'Discord Activity Preview': 'Aperçu de l’activité Discord',

  'Delete Aether Account & Local Vault': 'Supprimer le compte Aether et le coffre local',
  'Delete Aether Account': 'Supprimer le compte Aether',
  'AetherPlay System Software': 'Logiciel système AetherPlay',
  'Restart Now': 'Redémarrer maintenant',
  'Open Release': 'Ouvrir la version',
  'Checking GitHub...': 'Vérification GitHub...',
  'Check for System Update': 'Rechercher une mise à jour',
  'Launch AetherPlay at PC Startup': 'Lancer AetherPlay au démarrage du PC',
  'Close AetherPlay': 'Fermer AetherPlay',
  'Independence & Trademark Notice': 'Indépendance et mentions légales',
  'Navigate & Sliders': 'Naviguer et curseurs',

  // News Hub
  'All Stories': 'Tout',
  'PC & Hardware': 'PC & Matériel',
  'Releases & Updates': 'Sorties & Mises à jour',
  'Reviews & Features': 'Tests & Dossiers',
  'Deals & Free': 'Bons plans & Gratuit',
  'Gaming News': 'Actu Gaming',
  'Release / Update': 'Sortie / MAJ',
  'Feature / Review': 'Dossier / Test',
  'Deal / Giveaway': 'Bon plan / Offert',
  'Search headlines, games, GPU...': 'Rechercher un titre, un jeu, un GPU...',
  'Could Not Load Gaming News': 'Impossible de charger les actualités',
  'Retry Feeds': 'Réessayer',
  'No stories match your current filter.':
    'Aucun article ne correspond à ce filtre.',
  'Show All Stories': 'Tout afficher',
  'Retry Now': 'Réessayer',
  Featured: 'À la une',

  // Friends, Chat & Voice
  'Aether Friends': 'Amis Aether',
  'Join Voice': 'Rejoindre le vocal',
  'Local preview muted to prevent feedback':
    'Aperçu local coupé pour éviter l’écho',
  'Stop Stream': 'Arrêter le partage',
  'Aether Voice Party': 'Salon vocal Aether',
  'Connecting low-latency Opus audio...': 'Connexion audio Opus faible latence...',
  'Waiting for friends to join...': 'En attente de participants...',
  'Mute Microphone': 'Couper le micro',
  'Unmute Microphone': 'Réactiver le micro',
  'Deafen Audio': 'Couper le son',
  'Undeafen Audio': 'Réactiver le son',
  'Share Screen / Game': 'Partager l’écran / le jeu',
  'Stop Screen Share': 'Arrêter le partage d’écran',
  Unsend: 'Annuler l’envoi',
  'Delete for Me': 'Supprimer pour moi',
  '🚫 Message retracted': '🚫 Message retiré',
  'Choose a GIF': 'Choisir un GIF',

  // Downloads & Overlay
  'Download Manager': 'Gestionnaire de téléchargements',
  'No Active Downloads': 'Aucun téléchargement actif',
  'Queue Empty': 'File d’attente vide',
  'Open Folder': 'Ouvrir le dossier',
  Completed: 'Terminé',
  Paused: 'En pause',
  'Friends & Chat': 'Amis et discussion',
  Screenshot: 'Capture d’écran',
  'Web Browser': 'Navigateur Web',
  Downloads: 'Téléchargements',
  'Game & Trophies': 'Jeu et trophées',
  'AetherPlay Control Center Overlay': 'Overlay du centre de contrôle AetherPlay',
  'Live Tester': 'Testeur en direct',
  Shortcuts: 'Raccourcis',
  'Button Prompt Style': 'Style des icônes de manette',
  Overview: 'Aperçu',
  Wishlist: 'Liste de souhaits',
  'Steam Trophies': 'Trophées Steam',
};

interface LanguageContextValue {
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  toggleLanguage: () => void;
  t: (enText: string, params?: Record<string, string | number>) => string;
  tr: (enText: string, frText: string) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [language, setLanguageState] = useState<AppLanguage>(getInitialLanguage);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = language;
    }
  }, [language]);

  const setLanguage = useCallback((lang: AppLanguage) => {
    setLanguageState(lang);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
      } catch {
      }
    }
  }, []);

  const toggleLanguage = useCallback(() => {
    setLanguage(language === 'fr' ? 'en' : 'fr');
  }, [language, setLanguage]);

  const t = useCallback(
    (enText: string, params?: Record<string, string | number>) => {
      let text = language === 'fr' ? FR_DICTIONARY[enText] || enText : enText;
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          text = text.replaceAll(`{${k}}`, String(v));
        }
      }
      return text;
    },
    [language],
  );

  const tr = useCallback(
    (enText: string, frText: string) => (language === 'fr' ? frText : enText),
    [language],
  );

  const value = useMemo<LanguageContextValue>(
    () => ({ language, setLanguage, toggleLanguage, t, tr }),
    [language, setLanguage, toggleLanguage, t, tr],
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    return {
      language: 'en',
      setLanguage: () => undefined,
      toggleLanguage: () => undefined,
      t: (enText: string) => enText,
      tr: (enText: string) => enText,
    };
  }
  return ctx;
}
