// Configuração pública do app web do Firebase (projeto dadosufc). Não é segredo: a proteção dos dados
// está nas regras do Firestore (firestore.rules). Preencha com os valores de
// Console do Firebase → Configurações do projeto → Seus apps → App da Web → "Configuração do SDK".
// Enquanto estiver null, o site funciona normalmente e o botão de login fica escondido.
export interface FirebaseWebConfig { apiKey: string; authDomain: string; projectId: string; appId: string; messagingSenderId?: string; storageBucket?: string }
export const firebaseConfig: FirebaseWebConfig | null = {
  apiKey: 'AIzaSyCKnYWjJHjyt8lk4mqv5bP3QVfBjf2ODRI',
  authDomain: 'dadosufc.firebaseapp.com',
  projectId: 'dadosufc',
  storageBucket: 'dadosufc.firebasestorage.app',
  messagingSenderId: '785749780670',
  appId: '1:785749780670:web:8967b0c54b6098719596ef',
};
