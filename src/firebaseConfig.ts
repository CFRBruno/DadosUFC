// Configuração pública do app web do Firebase (projeto dadosufc). Não é segredo: a proteção dos dados
// está nas regras do Firestore (firestore.rules). Preencha com os valores de
// Console do Firebase → Configurações do projeto → Seus apps → App da Web → "Configuração do SDK".
// Enquanto estiver null, o site funciona normalmente e o botão de login fica escondido.
export interface FirebaseWebConfig { apiKey: string; authDomain: string; projectId: string; appId: string; messagingSenderId?: string; storageBucket?: string }
export const firebaseConfig: FirebaseWebConfig | null = null;
