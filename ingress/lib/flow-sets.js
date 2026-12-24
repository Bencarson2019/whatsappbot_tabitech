// Ready-made chat menus by type of business, in French and English. Choices marked 'ai' are answered from the client's
// own instructions and documents, so a set works before the client changes anything. Nothing here offers goods that
// WhatsApp restricts (alcohol, tobacco, medicines...): see docs/automation.md.

const ASK = {
  fr: { person: 'Parler à quelqu’un', hello: ['bonjour', 'bonsoir', 'salut', 'bjr', 'bsr', 'menu', 'accueil', 'aide'], menu: 'Menu (français)' },
  en: { person: 'Talk to a person', hello: ['hello', 'hi', 'hey', 'good morning', 'good afternoon', 'good evening', 'help', 'main menu'], menu: 'Menu (English)' }
};

// [title, next] or [title, question]: a question is sent, and the customer's answer goes to the AI.
const SETS = {
  school: {
    fr: ['Bienvenue ! Que souhaitez-vous savoir sur notre établissement ?', ['Inscriptions', 'Pour quel enfant est-ce ? Donnez-nous son âge et la classe souhaitée.'], ['Frais de scolarité', 'Pour quelle classe voulez-vous connaître les frais ?'], ['Calendrier scolaire', 'ai'], ['Transport et cantine', 'ai']],
    en: ['Welcome! What would you like to know about our school?', ['Admissions', "Who is it for? Please give the child's age and the class you want."], ['School fees', 'Which class would you like the fees for?'], ['School calendar', 'ai'], ['Transport and meals', 'ai']]
  },
  clinic: {
    fr: ["Bienvenue. Comment pouvons-nous vous aider ? En cas d'urgence, n'attendez pas de réponse ici : allez aux urgences les plus proches.", ['Prendre rendez-vous', 'Quel service vous intéresse, et quel jour et quelle heure vous conviennent ? Donnez aussi votre nom. Notre équipe confirmera.'], ['Services et tarifs', 'ai'], ['Horaires et adresse', 'ai']],
    en: ['Welcome. How can we help you? In an emergency, do not wait for a reply here: go to the nearest emergency room.', ['Book an appointment', 'Which service do you need, and which day and time suit you? Please give your name too. Our team will confirm.'], ['Services and prices', 'ai'], ['Hours and address', 'ai']]
  },
  shop: {
    fr: ['Bienvenue ! Que cherchez-vous ?', ['Prix et stock', 'Quel article cherchez-vous ? Précisez la taille, la couleur ou le modèle si possible.'], ['Passer commande', 'Indiquez les articles, les quantités, votre nom et votre quartier. Notre équipe confirmera le total.'], ['Livraison', 'ai'], ['Horaires et adresse', 'ai']],
    en: ['Welcome! What are you looking for?', ['Prices and stock', 'Which item are you looking for? Add the size, colour or model if you can.'], ['Place an order', 'Please give the items, quantities, your name and your area. Our team will confirm the total.'], ['Delivery', 'ai'], ['Hours and address', 'ai']]
  },
  online_shop: {
    fr: ['Bienvenue dans notre boutique en ligne ! Que souhaitez-vous faire ?', ['Trouver un article', 'Quel article cherchez-vous ? Un nom, une description ou un lien suffit. Précisez la taille ou la couleur.'], ['Passer commande', 'Indiquez les articles, les quantités, votre nom et votre adresse de livraison. Notre équipe confirmera le total.'], ['Suivre ma commande', 'Quel est le numéro de votre commande, ou le nom utilisé pour la passer ? Notre équipe vérifiera.'], ['Livraison, paiement', 'ai'], ['Retour ou échange', 'Quel article souhaitez-vous retourner ou échanger, et pour quelle raison ? Donnez aussi le numéro de commande.']],
    en: ['Welcome to our online shop! What would you like to do?', ['Find an item', 'Which item are you looking for? A name, a description or a link is enough. Add the size or colour.'], ['Place an order', 'Please give the items, quantities, your name and your delivery address. Our team will confirm the total.'], ['Track my order', 'What is your order number, or the name used for the order? Our team will check.'], ['Delivery, payment', 'ai'], ['Return or exchange', 'Which item would you like to return or exchange, and why? Please give the order number too.']]
  },
  hardware: {
    fr: ['Bienvenue à la quincaillerie ! Que vous faut-il ?', ['Prix et stock', 'Quel matériau ou outil cherchez-vous ? Précisez la dimension ou la marque.'], ['Demander un devis', 'Donnez la liste des articles avec les quantités, et le lieu du chantier. Notre équipe préparera le devis.'], ['Livraison chantier', 'ai'], ['Horaires et adresse', 'ai']],
    en: ['Welcome to our hardware store! What do you need?', ['Prices and stock', 'Which material or tool are you looking for? Please give the size or brand.'], ['Ask for a quote', 'Please list the items with quantities, and where the site is. Our team will prepare the quote.'], ['Site delivery', 'ai'], ['Hours and address', 'ai']]
  },
  real_estate: {
    fr: ['Bienvenue ! Quel est votre projet ?', ['Louer', 'Quel type de logement, quel quartier et quel budget par mois ?'], ['Acheter', 'Terrain, maison ou appartement ? Dans quelle ville et avec quel budget ?'], ['Visiter un bien', 'Quel bien souhaitez-vous visiter, et quel jour vous convient ? Donnez aussi votre nom.'], ['Confier mon bien', 'staff']],
    en: ['Welcome! What are you planning?', ['Rent', 'What type of home, which area and what monthly budget?'], ['Buy', 'Land, house or apartment? In which town and with what budget?'], ['Visit a property', 'Which property would you like to visit, and which day suits you? Please give your name too.'], ['List my property', 'staff']]
  },
  accounting: {
    fr: ['Bienvenue ! Sur quel sujet pouvons-nous vous aider ?', ['Créer une entreprise', "Quelle activité et quelle forme (établissement, SARL...) envisagez-vous ? Dans quelle ville ?"], ['Impôts et taxes', 'ai'], ['Comptabilité', 'ai'], ['Pièces à fournir', 'Pour quelle démarche voulez-vous la liste des pièces ?']],
    en: ['Welcome! What can we help you with?', ['Register a business', 'What activity and legal form (sole trader, LLC...) do you have in mind? In which town?'], ['Tax returns', 'ai'], ['Bookkeeping', 'ai'], ['Documents to bring', 'Which procedure do you need the list of documents for?']]
  },
  insurance: {
    fr: ['Bienvenue ! Comment pouvons-nous vous aider ?', ['Demander un devis', 'Quelle assurance vous intéresse (auto, santé, habitation, voyage, entreprise) ? Donnez aussi votre nom. Un conseiller préparera le devis.'], ['Déclarer un sinistre', 'staff'], ['Renouveler', 'Quel contrat souhaitez-vous renouveler, et à quel nom ? Un conseiller vous répondra.'], ['Nos garanties', 'ai'], ['Agences et horaires', 'ai']],
    en: ['Welcome! How can we help you?', ['Get a quote', 'Which insurance are you interested in (car, health, home, travel, business)? Please give your name too. An adviser will prepare the quote.'], ['Report a claim', 'staff'], ['Renew my policy', 'Which policy would you like to renew, and in whose name? An adviser will reply.'], ['What we cover', 'ai'], ['Offices and hours', 'ai']]
  },
  interior_design: {
    fr: ['Bienvenue ! Parlez-nous de votre intérieur.', ['Demander un devis', 'Quelles pièces souhaitez-vous aménager, dans quelle ville et avec quel budget ? Notre équipe vous répondra.'], ['Prendre rendez-vous', 'Quel jour et quelle heure vous conviennent, et où se trouve le lieu ? Donnez aussi votre nom. Notre équipe confirmera.'], ['Nos prestations', 'ai'], ['Délais et tarifs', 'ai']],
    en: ['Welcome! Tell us about your space.', ['Ask for a quote', 'Which rooms would you like done, in which town and with what budget? Our team will reply.'], ['Book a visit', 'Which day and time suit you, and where is the place? Please give your name too. Our team will confirm.'], ['What we do', 'ai'], ['Timing and prices', 'ai']]
  },
  restaurant: {
    fr: ['Bienvenue ! Que puis-je faire pour vous ?', ['Voir la carte', 'ai'], ['Réserver une table', 'Pour combien de personnes, quel jour et à quelle heure ? Donnez aussi votre nom. Notre équipe confirmera.'], ['Commander un repas', 'Quels plats et en quelle quantité ? Donnez votre nom et votre quartier. Notre équipe confirmera le total.'], ['Horaires et adresse', 'ai']],
    en: ['Welcome! What can I do for you?', ['See the menu', 'ai'], ['Book a table', 'For how many people, which day and what time? Please give your name too. Our team will confirm.'], ['Order food', 'Which dishes and how many? Please give your name and area. Our team will confirm the total.'], ['Hours and address', 'ai']]
  },
  services: {
    fr: ['Bienvenue ! Comment pouvons-nous vous aider ?', ['Nos services', 'ai'], ['Demander un devis', 'Décrivez votre besoin, le lieu et la date souhaitée. Notre équipe vous répondra avec un devis.'], ['Prendre rendez-vous', 'Quel jour et quelle heure vous conviennent ? Donnez aussi votre nom. Notre équipe confirmera.']],
    en: ['Welcome! How can we help you?', ['Our services', 'ai'], ['Ask for a quote', 'Please describe what you need, where, and by when. Our team will reply with a quote.'], ['Book an appointment', 'Which day and time suit you? Please give your name too. Our team will confirm.']]
  },
  general: {
    fr: ['Bienvenue ! Comment pouvons-nous vous aider ?', ['Produits et services', 'ai'], ['Prix', 'De quel produit ou service voulez-vous connaître le prix ?'], ['Horaires et adresse', 'ai']],
    en: ['Welcome! How can we help you?', ['Products, services', 'ai'], ['Prices', 'Which product or service would you like the price of?'], ['Hours and address', 'ai']]
  }
};

export const BUSINESS_TYPES = Object.keys(SETS);

/** The two menus (French, English) for a type of business, ready for cleanFlow(). Null for an unknown type. */
export function flowSet(type) {
  if (!Object.hasOwn(SETS, type)) return null;
  return ['fr', 'en'].map((lang) => {
    const [welcome, ...choices] = SETS[type][lang];
    const steps = [];
    const options = choices.map(([title, then]) => {
      if (then === 'ai' || then === 'staff') return { title, next: then };
      const id = `s${steps.length + 2}`;
      steps.push({ id, text: then, options: [] });
      return { title, next: id };
    });
    options.push({ title: ASK[lang].person, next: 'staff' });
    return { name: ASK[lang].menu, keywords: ASK[lang].hello, match_anywhere: false, on_first_message: false, steps: [{ id: 's1', text: welcome, options }, ...steps] };
  });
}

export const insertFlow = (client, tenantId, f, active, phoneNumberId = null) => client.query(
  `INSERT INTO wa_flows (tenant_id, name, keywords, match_anywhere, on_first_message, steps, is_active, phone_number_id)
   VALUES ($1::uuid, $2, $3::text[], $4, $5, $6::jsonb, $7, $8) RETURNING id`,
  [tenantId, f.name, f.keywords, f.match_anywhere, f.on_first_message, JSON.stringify(f.steps), active, phoneNumberId]
);
