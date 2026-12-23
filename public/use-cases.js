// The use cases shown on the public pages, with one sample conversation each, in French and English.
// Keep out anything WhatsApp does not allow (https://whatsappbusiness.com/policy/): alcohol, tobacco, medicines, health
// questions, loans, betting, and asking for card, account or ID numbers. tests/unit/use-cases.test.js looks for the obvious ones.
// Promise only what the bot does: it answers and hands over. It does not check stock, take payments or confirm bookings.
//
// Chat lines: ['c', text] customer, ['v', text] customer's voice note, ['b', text] bot, ['h'] handover, ['s', text] staff.
export const USE_CASES = [
  {
    id: 'school',
    icon: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11.5V17c3 2.5 9 2.5 12 0v-5.5M22 9v6"/>',
    fr: {
      name: 'Écoles', line: 'Répondre aux parents', who: 'Votre école',
      bot: ['Inscriptions, frais de scolarité et tranches', 'Pièces du dossier, uniforme, fournitures', 'Horaires, transport, dates de rentrée'],
      team: 'Votre secrétariat reçoit les visites à fixer et les cas particuliers.',
      chat: [
        ['c', 'Bonsoir, les inscriptions en 6e sont encore ouvertes ?'],
        ['b', 'Bonsoir ! Oui, les inscriptions en 6e sont ouvertes jusqu’au 30 août. L’inscription est à 25 000 FCFA et la scolarité à 180 000 FCFA, payable en trois tranches.'],
        ['c', 'Quels documents il faut apporter ?'],
        ['b', 'Une copie de l’acte de naissance, le dernier bulletin et 4 photos d’identité. Le secrétariat est ouvert du lundi au vendredi, de 7 h 30 à 15 h 30.'],
        ['c', 'Je voudrais visiter l’école avec mon fils samedi'],
        ['b', 'Avec plaisir. Je transmets votre demande au secrétariat, qui vous répond ici pour fixer l’heure.'],
        ['h'],
        ['s', 'Bonjour, c’est Mme Ngo du secrétariat. Samedi à 10 h vous convient ? Je vous attends à l’entrée.']
      ]
    },
    en: {
      name: 'Schools', line: 'Answer parents', who: 'Your school',
      bot: ['Admissions, school fees and instalments', 'Documents to bring, uniform, supplies', 'Opening hours, transport, term dates'],
      team: 'Your school office gets the visits to arrange and the special cases.',
      chat: [
        ['c', 'Good evening, is admission into Form 1 still open?'],
        ['b', 'Good evening! Yes, Form 1 admission is open until 30 August. Registration is 25,000 FCFA and tuition is 180,000 FCFA, payable in three instalments.'],
        ['c', 'Which documents should I bring?'],
        ['b', 'A copy of the birth certificate, the last report card and 4 passport photos. The office is open Monday to Friday, 7:30 am to 3:30 pm.'],
        ['c', 'I would like to visit the school with my son on Saturday'],
        ['b', 'You are welcome. I am passing your request to the school office, who will reply here to agree the time.'],
        ['h'],
        ['s', 'Hello, this is Mrs Ngo from the school office. Is Saturday at 10 am good for you? I will meet you at the entrance.']
      ]
    }
  },
  {
    id: 'clinic',
    icon: '<path d="M4 21V6l8-3 8 3v15M2 21h20"/><path d="M12 8v6M9 11h6M10 21v-4h4v4"/>',
    fr: {
      name: 'Cliniques', line: 'Horaires et rendez-vous', who: 'Votre clinique',
      bot: ['Horaires, adresse et itinéraire', 'Services proposés et jours de consultation', 'Tarif des consultations'],
      team: 'Votre accueil confirme les rendez-vous. L’assistant ne donne aucun avis médical.',
      chat: [
        ['c', 'Bonjour, vous consultez le samedi ?'],
        ['b', 'Bonjour ! Oui, la clinique reçoit le samedi de 8 h à 13 h, et du lundi au vendredi de 7 h 30 à 18 h.'],
        ['c', 'C’est combien la consultation avec le pédiatre ?'],
        ['b', 'La consultation avec le pédiatre est à 10 000 FCFA. Il reçoit le mardi, le jeudi et le samedi.'],
        ['c', 'Je veux un rendez-vous samedi matin'],
        ['b', 'Je transmets à l’accueil, qui vous confirme l’heure ici. Merci de ne pas envoyer d’informations médicales dans ce chat : le médecin en parlera avec vous sur place.'],
        ['h'],
        ['s', 'Bonjour, ici l’accueil. Samedi à 9 h 15, c’est noté. Merci d’arriver 10 minutes avant.']
      ]
    },
    en: {
      name: 'Clinics', line: 'Hours and appointments', who: 'Your clinic',
      bot: ['Opening hours, address and directions', 'Services offered and consultation days', 'Consultation fees'],
      team: 'Your front desk confirms appointments. The assistant never gives medical advice.',
      chat: [
        ['c', 'Hello, do you see patients on Saturdays?'],
        ['b', 'Hello! Yes, the clinic is open on Saturday from 8 am to 1 pm, and Monday to Friday from 7:30 am to 6 pm.'],
        ['c', 'How much is a consultation with the paediatrician?'],
        ['b', 'A consultation with the paediatrician is 10,000 FCFA. The paediatrician is in on Tuesday, Thursday and Saturday.'],
        ['c', 'I want an appointment on Saturday morning'],
        ['b', 'I am passing this to the front desk, who will confirm the time here. Please do not send medical details in this chat: the doctor will discuss them with you at the clinic.'],
        ['h'],
        ['s', 'Hello, front desk here. Saturday at 9:15 am is booked. Please come 10 minutes early.']
      ]
    }
  },
  {
    id: 'shop',
    icon: '<path d="M3 9l2-5h14l2 5M4 9v11h16V9M3 9h18"/><path d="M9 20v-6h6v6"/>',
    fr: {
      name: 'Boutiques', line: 'Prix, horaires, livraison', who: 'Votre boutique',
      bot: ['Prix et articles que vous vendez', 'Horaires, adresse, moyens de paiement', 'Zones et frais de livraison'],
      team: 'Vos vendeurs vérifient le stock et confirment la commande.',
      chat: [
        ['c', 'Bonsoir, vous vendez les ventilateurs sur pied ?'],
        ['b', 'Bonsoir ! Oui. Le modèle 16 pouces est à 18 500 FCFA et le modèle 18 pouces à 24 000 FCFA, avec 6 mois de garantie.'],
        ['v', 'Vous livrez à Bonabéri ? Et c’est combien ?'],
        ['b', 'Oui, nous livrons à Bonabéri pour 2 000 FCFA. Vous pouvez payer à la livraison ou par Mobile Money.'],
        ['c', 'Ok je prends le 18 pouces'],
        ['b', 'Très bon choix. Je passe votre demande à un vendeur, qui vérifie le stock et vous confirme la livraison ici.'],
        ['h'],
        ['s', 'Bonjour, c’est Junior. Le 18 pouces est disponible. Je peux livrer demain entre 10 h et 12 h. Quel est le point de repère ?']
      ]
    },
    en: {
      name: 'Shops', line: 'Prices, hours, delivery', who: 'Your shop',
      bot: ['Prices and items you sell', 'Opening hours, address, ways to pay', 'Delivery areas and fees'],
      team: 'Your sales staff check the stock and confirm the order.',
      chat: [
        ['c', 'Good evening, do you sell standing fans?'],
        ['b', 'Good evening! Yes. The 16-inch model is 18,500 FCFA and the 18-inch model is 24,000 FCFA, with a 6-month warranty.'],
        ['v', 'Do you deliver to Bonabéri? And how much is it?'],
        ['b', 'Yes, we deliver to Bonabéri for 2,000 FCFA. You can pay on delivery or by Mobile Money.'],
        ['c', 'Ok, I will take the 18-inch'],
        ['b', 'Great choice. I am passing your request to our sales staff, who will check the stock and confirm the delivery here.'],
        ['h'],
        ['s', 'Hello, this is Junior. The 18-inch is available. I can deliver tomorrow between 10 am and 12 noon. What is the nearest landmark?']
      ]
    }
  },
  {
    id: 'online-shop',
    icon: '<path d="M2 4h3l2.5 11h11L21 7H6"/><circle cx="9" cy="19.5" r="1.5"/><circle cx="17" cy="19.5" r="1.5"/>',
    fr: {
      name: 'Boutiques en ligne', line: 'Aider avant et après l’achat', who: 'Votre boutique en ligne',
      bot: ['Tailles, couleurs et prix', 'Délais et frais de livraison par ville', 'Échanges et retours'],
      team: 'Votre équipe suit les colis et règle les échanges.',
      chat: [
        ['c', 'Hello, la robe en pagne existe en taille L ?'],
        ['b', 'Bonjour ! Oui, la robe en pagne se fait du S au XXL, à 15 000 FCFA. Pour la taille L, comptez 100 à 104 cm de tour de poitrine.'],
        ['c', 'Et si ça ne me va pas ?'],
        ['b', 'Vous avez 7 jours pour l’échanger contre une autre taille, si elle n’a pas été portée. Les frais de retour sont à votre charge.'],
        ['c', 'Vous expédiez à Bafoussam ?'],
        ['b', 'Oui, par agence de voyage : 1 500 FCFA, en 24 à 48 heures. Voulez-vous commander la taille L ?'],
        ['c', 'Oui, en bleu'],
        ['b', 'Parfait : robe en pagne, taille L, bleu, pour Bafoussam. Un collègue vérifie la disponibilité et vous répond ici.'],
        ['h'],
        ['s', 'Bonjour, c’est Carine. Il en reste une en bleu, je vous la réserve. Je vous envoie le total.']
      ]
    },
    en: {
      name: 'Online shops', line: 'Help before and after the sale', who: 'Your online shop',
      bot: ['Sizes, colours and prices', 'Delivery times and fees by town', 'Exchanges and returns'],
      team: 'Your team follows the parcels and handles exchanges.',
      chat: [
        ['c', 'Hello, does the Ankara dress come in size L?'],
        ['b', 'Hello! Yes, the Ankara dress comes in S to XXL, at 15,000 FCFA. Size L fits a bust of 100 to 104 cm.'],
        ['c', 'What if it does not fit?'],
        ['b', 'You have 7 days to exchange it for another size, if it has not been worn. You pay the return delivery.'],
        ['c', 'Do you ship to Bafoussam?'],
        ['b', 'Yes, by bus agency: 1,500 FCFA, in 24 to 48 hours. Would you like to order size L?'],
        ['c', 'Yes, in blue'],
        ['b', 'Perfect: Ankara dress, size L, blue, to Bafoussam. A colleague will check that it is available and reply here.'],
        ['h'],
        ['s', 'Hello, this is Carine. There is one left in blue, I have kept it for you. I am sending you the total.']
      ]
    }
  },
  {
    id: 'restaurant',
    icon: '<path d="M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-3 1-4 5-4 10h4"/>',
    fr: {
      name: 'Restaurants', line: 'Menu, commandes, réservations', who: 'Votre restaurant',
      bot: ['Menu du jour et prix', 'Horaires et zones de livraison', 'Demandes de réservation et de traiteur'],
      team: 'Votre équipe confirme les tables et les commandes.',
      chat: [
        ['c', 'Bonjour, il y a quoi au menu à midi ?'],
        ['b', 'Bonjour ! À midi : ndolé aux crevettes à 3 500 FCFA, poulet DG à 5 000 FCFA et poisson braisé avec bâton à 4 000 FCFA.'],
        ['v', 'Je veux réserver pour huit personnes demain soir, vers dix-neuf heures.'],
        ['b', 'C’est noté : 8 personnes demain à 19 h. À quel nom, s’il vous plaît ?'],
        ['c', 'Au nom de Mballa'],
        ['b', 'Merci ! Je transmets à l’équipe, qui vous confirme la table ici.'],
        ['h'],
        ['s', 'Bonsoir, table de 8 en terrasse confirmée pour demain 19 h, au nom de Mballa. À demain !']
      ]
    },
    en: {
      name: 'Restaurants', line: 'Menu, orders, bookings', who: 'Your restaurant',
      bot: ['Menu of the day and prices', 'Opening hours and delivery areas', 'Table and catering requests'],
      team: 'Your team confirms tables and orders.',
      chat: [
        ['c', 'Hello, what is on the lunch menu?'],
        ['b', 'Hello! For lunch: ndolé with shrimps at 3,500 FCFA, chicken DG at 5,000 FCFA and grilled fish with bobolo at 4,000 FCFA.'],
        ['v', 'I want to book for eight people tomorrow evening, around seven.'],
        ['b', 'Noted: 8 people tomorrow at 7 pm. What name should I put, please?'],
        ['c', 'Mballa'],
        ['b', 'Thank you! I am passing this to the team, who will confirm the table here.'],
        ['h'],
        ['s', 'Good evening, a terrace table for 8 is confirmed for tomorrow at 7 pm, under Mballa. See you tomorrow!']
      ]
    }
  },
  {
    id: 'real-estate',
    icon: '<path d="M3 11l9-7 9 7M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
    fr: {
      name: 'Immobilier', line: 'Trier les demandes, fixer les visites', who: 'Votre agence immobilière',
      bot: ['Biens à louer ou à vendre, prix, quartier', 'Conditions : avance, caution, frais de visite', 'Budget et besoins du client'],
      team: 'Vos agents reçoivent un client déjà renseigné et fixent la visite.',
      chat: [
        ['c', 'Bonjour, je cherche un appartement 2 chambres à Yaoundé'],
        ['b', 'Bonjour ! Nous avons deux appartements de 2 chambres : un à Bastos à 250 000 FCFA par mois et un à Biyem-Assi à 120 000 FCFA. Quel est votre budget ?'],
        ['c', 'Autour de 130 000'],
        ['b', 'Celui de Biyem-Assi vous conviendrait : 2 chambres, 2 douches, forage et parking. Les conditions sont 6 mois d’avance et 2 mois de caution.'],
        ['c', 'Je peux le visiter quand ?'],
        ['b', 'Quel jour vous arrange ? Je transmets à l’agent chargé de ce bien.'],
        ['c', 'Jeudi après-midi'],
        ['b', 'Merci, je lui transmets votre demande pour jeudi après-midi. Il vous répond ici.'],
        ['h'],
        ['s', 'Bonjour, c’est Patrick. Jeudi à 15 h, rendez-vous au carrefour Biyem-Assi ?']
      ]
    },
    en: {
      name: 'Real estate', line: 'Sort requests, arrange visits', who: 'Your estate agency',
      bot: ['Homes to rent or buy, price, area', 'Terms: advance, deposit, visit fees', 'The customer’s budget and needs'],
      team: 'Your agents receive a customer whose needs are already known and arrange the visit.',
      chat: [
        ['c', 'Hello, I am looking for a 2-bedroom flat in Yaoundé'],
        ['b', 'Hello! We have two 2-bedroom flats: one in Bastos at 250,000 FCFA a month and one in Biyem-Assi at 120,000 FCFA. What is your budget?'],
        ['c', 'Around 130,000'],
        ['b', 'The one in Biyem-Assi would suit you: 2 bedrooms, 2 bathrooms, borehole and parking. The terms are 6 months in advance and a 2-month deposit.'],
        ['c', 'When can I visit?'],
        ['b', 'Which day suits you? I will pass it to the agent in charge of this flat.'],
        ['c', 'Thursday afternoon'],
        ['b', 'Thank you, I am passing on your request for Thursday afternoon. The agent will reply here.'],
        ['h'],
        ['s', 'Hello, this is Patrick. Thursday at 3 pm, shall we meet at Carrefour Biyem-Assi?']
      ]
    }
  },
  {
    id: 'accounting',
    icon: '<path d="M6 3h9l4 4v14H6zM15 3v4h4"/><path d="M9 12h7M9 16h7"/>',
    fr: {
      name: 'Comptabilité et fiscalité', line: 'Création d’entreprise, déclarations', who: 'Votre cabinet',
      bot: ['Services et tarifs du cabinet', 'Étapes et pièces à préparer', 'Horaires et adresse du bureau'],
      team: 'Vos conseillers traitent chaque dossier et tout ce qui demande un avis.',
      chat: [
        ['c', 'Bonjour, je veux créer une SARL. Vous pouvez m’aider ?'],
        ['b', 'Bonjour ! Oui, nous nous occupons de tout le dossier. Notre forfait de création de SARL est à 150 000 FCFA, frais officiels non compris.'],
        ['c', 'Je dois préparer quoi ?'],
        ['b', 'Pour le premier rendez-vous : le nom souhaité, l’activité, l’adresse du siège et la liste des associés. Apportez les pièces d’identité au bureau, ne les envoyez pas ici.'],
        ['c', 'Et après, vous faites aussi les déclarations fiscales ?'],
        ['b', 'Oui, chaque mois, à partir de 30 000 FCFA selon l’activité. Un conseiller peut vous proposer un tarif précis. Je le préviens ?'],
        ['c', 'Oui merci'],
        ['b', 'C’est fait. Un conseiller vous répond ici.'],
        ['h'],
        ['s', 'Bonjour, c’est Mireille. Quelle sera votre activité ? Je peux vous recevoir mercredi à 11 h.']
      ]
    },
    en: {
      name: 'Accounting and tax', line: 'Business registration, tax filing', who: 'Your firm',
      bot: ['Your services and fees', 'Steps and documents to prepare', 'Office hours and address'],
      team: 'Your advisers handle each file and anything that needs advice.',
      chat: [
        ['c', 'Hello, I want to register a limited company. Can you help?'],
        ['b', 'Hello! Yes, we handle the whole file. Our company registration package is 150,000 FCFA, official fees not included.'],
        ['c', 'What should I prepare?'],
        ['b', 'For the first meeting: the name you want, the activity, the office address and the list of partners. Bring identity documents to the office, please do not send them here.'],
        ['c', 'And afterwards, do you also file taxes?'],
        ['b', 'Yes, every month, from 30,000 FCFA depending on the activity. An adviser can give you an exact price. Shall I let them know?'],
        ['c', 'Yes, thank you'],
        ['b', 'Done. An adviser will reply here.'],
        ['h'],
        ['s', 'Hello, this is Mireille. What will the company do? I can see you on Wednesday at 11 am.']
      ]
    }
  },
  {
    id: 'services',
    icon: '<path d="M14.5 6.5a4 4 0 0 0-5.3 5L3 17.7 6.3 21l6.2-6.2a4 4 0 0 0 5-5.3L15 12l-3-3z"/>',
    fr: {
      name: 'Services', line: 'Devis, réparations, interventions', who: 'Votre entreprise de services',
      bot: ['Prestations, tarifs et délais', 'Zones d’intervention', 'Détails utiles pour préparer le devis'],
      team: 'Vos techniciens arrivent en sachant déjà ce qu’il faut faire.',
      chat: [
        ['c', 'Bonsoir, vous réparez les climatiseurs ?'],
        ['b', 'Bonsoir ! Oui, à Douala. Le déplacement et le diagnostic sont à 5 000 FCFA, déduits si vous faites la réparation. Quel est le problème ?'],
        ['v', 'Il souffle, mais l’air n’est pas froid. C’est un split d’environ trois ans.'],
        ['b', 'Merci. Un split de 3 ans qui souffle sans refroidir : un technicien doit le voir. Dans quel quartier êtes-vous ?'],
        ['c', 'Makepe, demain matin si possible'],
        ['b', 'Je transmets : split à Makepe, demain matin. L’équipe vous confirme le passage ici.'],
        ['h'],
        ['s', 'Bonsoir, c’est Serge. Je passe demain à 9 h. Gardez l’appareil éteint d’ici là.']
      ]
    },
    en: {
      name: 'Services', line: 'Quotes, repairs, call-outs', who: 'Your service business',
      bot: ['Services, prices and lead times', 'Areas you cover', 'Details you need to prepare a quote'],
      team: 'Your technicians arrive already knowing what the job is.',
      chat: [
        ['c', 'Good evening, do you repair air conditioners?'],
        ['b', 'Good evening! Yes, in Douala. The visit and diagnosis cost 5,000 FCFA, taken off the bill if you go ahead with the repair. What is the problem?'],
        ['v', 'It blows, but the air is not cold. It is a split unit, about three years old.'],
        ['b', 'Thank you. A 3-year-old split unit that blows without cooling: a technician needs to see it. Which area are you in?'],
        ['c', 'Makepe, tomorrow morning if possible'],
        ['b', 'I am passing this on: split unit in Makepe, tomorrow morning. The team will confirm the visit here.'],
        ['h'],
        ['s', 'Good evening, this is Serge. I will come tomorrow at 9 am. Please keep the unit off until then.']
      ]
    }
  },
  {
    id: 'quincaillerie',
    icon: '<path d="M13 4h5l3 3-3 3h-5zM13 5.5H8L5 8.5h8M10 8.5V21h3V10"/>',
    fr: {
      name: 'Quincailleries', line: 'Matériaux, quantités, livraison', who: 'Votre quincaillerie',
      bot: ['Prix du ciment, du fer, des carreaux', 'Tarifs de gros et de détail', 'Livraison sur chantier'],
      team: 'Vos vendeurs préparent la facture pro forma et confirment le camion.',
      chat: [
        ['c', 'Bonjour, le sac de ciment est à combien ?'],
        ['b', 'Bonjour ! Le sac de 50 kg est à 5 200 FCFA, et à 5 000 FCFA à partir de 50 sacs.'],
        ['c', 'Et le fer de 10 ?'],
        ['b', 'La barre de fer de 10 est à 4 300 FCFA. Vous construisez à Douala ? Nous livrons sur chantier.'],
        ['c', 'Oui, à Logpom. 80 sacs et 60 barres de 10'],
        ['b', 'Pour 80 sacs et 60 barres : 400 000 + 258 000 = 658 000 FCFA, livraison non comprise. Un vendeur vous envoie la pro forma ici.'],
        ['h'],
        ['s', 'Bonjour, c’est Alain. Le stock est bon. Livraison à Logpom : 15 000 FCFA, demain matin. Je prépare la pro forma.']
      ]
    },
    en: {
      name: 'Hardware stores', line: 'Materials, quantities, delivery', who: 'Your hardware store',
      bot: ['Prices of cement, iron rods, tiles', 'Wholesale and retail prices', 'Delivery to the building site'],
      team: 'Your sales staff prepare the pro forma invoice and confirm the truck.',
      chat: [
        ['c', 'Hello, how much is a bag of cement?'],
        ['b', 'Hello! A 50 kg bag is 5,200 FCFA, or 5,000 FCFA each from 50 bags.'],
        ['c', 'And the 10 mm iron rod?'],
        ['b', 'A 10 mm iron rod is 4,300 FCFA. Are you building in Douala? We deliver to the site.'],
        ['c', 'Yes, in Logpom. 80 bags and 60 rods of 10'],
        ['b', 'For 80 bags and 60 rods: 400,000 + 258,000 = 658,000 FCFA, delivery not included. Our sales staff will send you the pro forma here.'],
        ['h'],
        ['s', 'Hello, this is Alain. We have the stock. Delivery to Logpom is 15,000 FCFA, tomorrow morning. I am preparing the pro forma.']
      ]
    }
  },
  {
    id: 'insurance',
    icon: '<path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
    fr: {
      name: 'Assurances', line: 'Devis, échéances, questions', who: 'Votre agence d’assurance',
      bot: ['Types de contrats et ce qu’ils couvrent', 'Informations à préparer pour un devis', 'Démarches en cas d’accident'],
      team: 'Vos conseillers calculent le devis et suivent les sinistres.',
      chat: [
        ['c', 'Bonjour, je veux assurer ma voiture'],
        ['b', 'Bonjour ! Nous proposons deux formules : au tiers, et tous risques, qui couvre aussi votre propre voiture. Laquelle vous intéresse ?'],
        ['c', 'Au tiers. C’est combien ?'],
        ['b', 'Le prix dépend de la puissance et de l’usage. Quelle est la marque, la puissance en CV, et est-ce pour un usage personnel ou professionnel ?'],
        ['c', 'Toyota Corolla, 7 CV, personnel'],
        ['b', 'Merci : Toyota Corolla, 7 CV, usage personnel, au tiers. Je transmets à un conseiller, qui vous envoie le devis ici.'],
        ['h'],
        ['s', 'Bonjour, c’est Estelle. Je prépare votre devis. Vous le voulez pour 6 mois ou pour 12 mois ?']
      ]
    },
    en: {
      name: 'Insurance', line: 'Quotes, renewals, questions', who: 'Your insurance agency',
      bot: ['Types of cover and what they include', 'Information to prepare for a quote', 'What to do after an accident'],
      team: 'Your advisers work out the quote and follow the claims.',
      chat: [
        ['c', 'Hello, I want to insure my car'],
        ['b', 'Hello! We offer two options: third party, and comprehensive, which also covers your own car. Which one interests you?'],
        ['c', 'Third party. How much is it?'],
        ['b', 'The price depends on the engine rating and the use. What is the make, the rating in CV, and is it for private or business use?'],
        ['c', 'Toyota Corolla, 7 CV, private'],
        ['b', 'Thank you: Toyota Corolla, 7 CV, private use, third party. I am passing this to an adviser, who will send you the quote here.'],
        ['h'],
        ['s', 'Hello, this is Estelle. I am preparing your quote. Would you like it for 6 or 12 months?']
      ]
    }
  },
  {
    id: 'interior-design',
    icon: '<path d="M5 11V7a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v4"/><path d="M3 11a2 2 0 0 1 4 0v3h10v-3a2 2 0 0 1 4 0v7H3zM6 18v2M18 18v2"/>',
    fr: {
      name: 'Décoration intérieure', line: 'Projets, budgets, rendez-vous', who: 'Votre studio de décoration',
      bot: ['Prestations et fourchettes de prix', 'Pièces, surface, style et budget du client', 'Délais et déroulement d’un projet'],
      team: 'Vos décorateurs reçoivent un projet déjà décrit et fixent la visite.',
      chat: [
        ['c', 'Bonsoir, je veux refaire mon salon'],
        ['b', 'Bonsoir ! Avec plaisir. Quelle est la surface à peu près, et quel style aimez-vous ?'],
        ['v', 'Environ trente mètres carrés. J’aime le moderne, avec du bois et des couleurs claires.'],
        ['b', 'Très joli. Pour un salon de 30 m², nos projets commencent à 600 000 FCFA, conception et pose comprises, hors meubles. Avez-vous un budget en tête ?'],
        ['c', 'Entre 800 000 et 1 million'],
        ['b', 'Merci, c’est une bonne base. Je transmets à notre décoratrice, qui vous propose une visite ici.'],
        ['h'],
        ['s', 'Bonsoir, c’est Linda. Je peux passer mardi à 16 h pour prendre les mesures. Vous êtes dans quel quartier ?']
      ]
    },
    en: {
      name: 'Interior design', line: 'Projects, budgets, visits', who: 'Your design studio',
      bot: ['Services and price ranges', 'The customer’s rooms, size, style and budget', 'Timing and steps of a project'],
      team: 'Your designers receive a project already described and arrange the visit.',
      chat: [
        ['c', 'Good evening, I want to redo my living room'],
        ['b', 'Good evening! With pleasure. Roughly how big is it, and what style do you like?'],
        ['v', 'About thirty square metres. I like modern, with wood and light colours.'],
        ['b', 'Lovely. For a 30 m² living room, our projects start at 600,000 FCFA, design and fitting included, furniture not included. Do you have a budget in mind?'],
        ['c', 'Between 800,000 and 1 million'],
        ['b', 'Thank you, that is a good starting point. I am passing this to our designer, who will suggest a visit here.'],
        ['h'],
        ['s', 'Good evening, this is Linda. I can come on Tuesday at 4 pm to take measurements. Which area are you in?']
      ]
    }
  }
];
