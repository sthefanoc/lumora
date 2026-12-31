import type { Catalog } from '../messages.ts';

export default {
  'common.loading': 'Chargement…',
  'common.retry': 'Réessayer',
  'common.home': 'Aller à l’accueil',
  'common.cancel': 'Annuler',
  'common.save': 'Enregistrer',
  'common.edit': 'Modifier',
  'common.remove': 'Retirer',
  'common.back': 'Retour',
  'common.more': 'Afficher plus',
  'common.working': '(veuillez patienter…)',
  'signIn.title': 'Connectez-vous à Lumora',
  'signIn.explanation':
    'Gérez ce que vos écrans affichent. La connexion se fait sur la page de votre fournisseur d’identité.',
  'signIn.action': 'Se connecter',
  'signIn.failed': 'La connexion a échoué',
  'signIn.renewed': 'Vous êtes de nouveau connecté',
  'signIn.closeWindow': 'Fermez cette fenêtre et continuez dans la précédente.',
  'signIn.expired': 'Votre session est terminée',
  'signIn.expiredHelp':
    'Reconnectez-vous dans une nouvelle fenêtre pour continuer. Rien de ce que vous avez saisi ici n’est perdu.',
  'signIn.again': 'Se reconnecter',
  'session.language': 'Langue',
  'session.signOut': 'Se déconnecter',
  'mfa.title': 'Confirmez votre identité',
  'mfa.explanation':
    'Les administrateurs et les opérateurs doivent se connecter avec l’authentification multifacteur (MFA). Reconnectez-vous et effectuez la seconde étape.',
  'mfa.action': 'Se connecter avec la MFA',
  'invitation.title': 'Invitation à Lumora',
  'invitation.signIn':
    'Connectez-vous d’abord avec le compte que vous utiliserez pour Lumora. Vous pourrez ensuite accepter l’invitation.',
  'invitation.explanation':
    'En acceptant, votre compte rejoint l’organisation qui a envoyé l’invitation.',
  'invitation.accept': 'Accepter l’invitation',
  'invitation.otherPerson': 'Se déconnecter et utiliser un autre compte',
  'invitation.incomplete':
    'Le lien d’invitation est incomplet. Copiez le lien entier et ouvrez-le de nouveau.',
  'invitation.invalid':
    'Cette invitation n’est plus valable. Elle a peut-être expiré ou déjà été utilisée. Demandez-en une nouvelle à la personne qui vous a invité.',
  'home.choose': 'Que voulez-vous ouvrir\u00A0?',
  'home.noAccess': 'Vous n’avez pas encore d’accès',
  'home.noAccessHelp':
    'Demandez un lien d’invitation à un administrateur de votre organisation et ouvrez-le dans ce navigateur.',
  'notFound.title': 'Page introuvable',
  'notFound.explanation':
    'L’adresse est incorrecte ou vous n’avez pas accès à cette page.',
  'nav.skip': 'Aller au contenu',
  'nav.label': 'Principale',
  'nav.switch': 'Changer',
  'nav.venues': 'Sites',
  'nav.campaigns': 'Campagnes',
  'nav.media': 'Médias',
  'nav.members': 'Membres',
  'nav.history': 'Historique',
  'role.administrator': 'Administrateur',
  'role.administrator.help':
    'Gère tout dans l’organisation et a besoin de la MFA pour se connecter.',
  'role.editor': 'Éditeur',
  'role.editor.help': 'Rédige et publie des avis dans les sites attribués.',
  'role.operator': 'Opérateur de la plateforme',
  'form.characters': '{used} sur {limit} caractères.',
  'form.leave':
    'Des modifications ne sont pas enregistrées. Quitter cette page et les abandonner\u00A0?',
  'form.loadLatest': 'Charger la version actuelle',
  'form.loadLatestHint': 'Cela remplace ce que vous avez saisi.',
  'time.starts': 'Début',
  'time.ends': 'Fin',
  'time.zone': 'Fuseau horaire\u00A0: {zone}.',
  'time.repeated':
    'L’horloge recule ce jour-là et cette heure se produit deux fois. Laquelle\u00A0?',
  'time.first': 'La première ({offset})',
  'time.second': 'La seconde ({offset})',
  'error.label': 'Erreur\u00A0:',
  'error.field': '{field}\u00A0: {problem}',
  'error.requestId': 'Code pour l’assistance\u00A0: {id}',
  'error.popup':
    'Le navigateur a bloqué la nouvelle fenêtre. Autorisez les fenêtres pop-up pour ce site et réessayez.',
  'error.signIn':
    'Le fournisseur d’identité n’a pas confirmé la connexion. Réessayez.',
  'error.transfer':
    'Le fichier n’est pas arrivé dans le stockage. Vérifiez la connexion et envoyez-le de nouveau.',
  'error.unreachable':
    'Le service n’a pas répondu. Vérifiez la connexion et réessayez.',
  'error.rateLimitedFor': {
    one: 'Trop de requêtes. Réessayez dans {count} seconde.',
    many: 'Trop de requêtes. Réessayez dans {count} de secondes.',
    other: 'Trop de requêtes. Réessayez dans {count} secondes.',
  },
  'error.malformed_request':
    'La requête était incomplète. Rechargez la page et réessayez.',
  'error.binding_revoked': 'Cet appareil a été dissocié.',
  'error.invalid_token': 'Votre session n’est plus valable. Reconnectez-vous.',
  'error.binding_pending': 'Cet appareil attend encore une confirmation.',
  'error.forbidden': 'Vous n’avez pas l’autorisation de faire cela.',
  'error.mfa_required':
    'Connectez-vous avec l’authentification multifacteur (MFA) pour continuer.',
  'error.manifest_not_available':
    'Il n’y a pas encore de programmation pour cet appareil.',
  'error.not_found': 'Cet élément n’existe pas ou vous n’y avez pas accès.',
  'error.already_decided':
    'Une autre personne a déjà décidé pour cette campagne. Rechargez la page pour voir la décision.',
  'error.already_member':
    'Votre compte fait déjà partie de cette organisation.',
  'error.approval_required':
    'La campagne doit être approuvée avant d’être publiée.',
  'error.asset_not_publishable':
    'Le média ne peut pas être publié. Il n’est pas prêt ou ses droits d’utilisation ont pris fin.',
  'error.binding_not_pending':
    'Cette association n’attend plus de confirmation. Créez un nouveau code.',
  'error.idempotency_key_reused':
    'Cette requête a déjà servi à une autre action. Rechargez la page et réessayez.',
  'error.invitation_not_expired':
    'L’invitation actuelle est encore valable. Une nouvelle n’est possible qu’après son expiration.',
  'error.last_administrator':
    'L’organisation a besoin d’au moins un administrateur actif.',
  'error.organization_has_member':
    'L’organisation a déjà un membre, qui peut inviter d’autres personnes.',
  'error.public_key_in_use':
    'La clé de cet appareil est déjà utilisée. Réinitialisez l’appareil et associez-le de nouveau.',
  'error.publication_ended': 'Cette publication est déjà terminée.',
  'error.schedule_full':
    'L’un des écrans a déjà trop de publications. Retirez-en une avant d’en publier une autre.',
  'error.upload_incomplete':
    'Le fichier n’a pas été envoyé en entier. Envoyez-le de nouveau.',
  'error.upload_limit_reached':
    'Votre organisation a trop d’envois en attente. Attendez leur traitement et réessayez.',
  'error.target_group_changed':
    'Le groupe d’écrans a changé pendant votre vérification. Contrôlez la liste actuelle et confirmez de nouveau.',
  'error.version_mismatch':
    'Une autre personne a modifié cet élément après l’ouverture de la page. Rien n’a été enregistré.',
  'error.payload_too_large': 'Le contenu envoyé est trop volumineux.',
  'error.unsupported_media_type': 'Le serveur n’accepte pas ce format.',
  'error.invalid_request': 'Corrigez les champs signalés.',
  'error.organization_required': 'Choisissez d’abord une organisation.',
  'error.if_match_required':
    'La version que vous avez modifiée manque. Rechargez la page et réessayez.',
  'error.rate_limited': 'Trop de requêtes. Patientez un instant et réessayez.',
  'error.internal_error': 'Un problème est survenu. Réessayez.',
  'error.identity_provider_unavailable':
    'Le fournisseur d’identité n’est pas disponible. Réessayez dans un instant.',
  'error.storage_unavailable':
    'Le stockage n’est pas disponible. Réessayez dans un instant.',
  'field.required': 'Remplissez ce champ.',
  'field.invalid_value': 'Cette valeur n’est pas valable.',
  'field.too_short': 'Remplissez ce champ ou utilisez une valeur plus grande.',
  'field.too_long': 'La valeur est trop longue ou trop grande.',
  'field.unknown_field': 'Ce champ n’est pas accepté.',
  'field.duplicate_value': 'Une valeur apparaît plusieurs fois.',
  'field.control_character_not_allowed':
    'Le texte contient des caractères invisibles non autorisés. Saisissez-le au lieu de le coller.',
  'field.markup_not_allowed': 'Utilisez uniquement du texte brut, sans HTML.',
  'field.text_overflow':
    'Le texte ne tient pas à l’écran. Raccourcissez-le ou utilisez moins de lignes.',
  'field.must_be_future': 'Choisissez une heure dans le futur.',
  'field.end_not_after_start': 'La fin doit être postérieure au début.',
  'field.outside_approved_interval':
    'Restez dans la période approuvée de la campagne.',
  'field.exceeds_24_hours': 'Le maximum est de 24 heures.',
  'field.exceeds_100_mib': 'Le fichier dépasse 100 Mio.',
  'field.administrator_has_all_venues':
    'Un administrateur a déjà accès à tous les sites.',
  'field.orientation_not_available':
    'Seuls les écrans verticaux sont disponibles pour l’instant.',
  'field.reference_not_found':
    'Cet élément n’existe plus ou vous n’y avez pas accès.',
  'field.asset_not_publishable':
    'Le média n’est pas prêt ou ses droits d’utilisation ont pris fin.',
  'field.asset_type_not_allowed':
    'Ce type de média ne convient pas ici. Utilisez une image.',
  'field.different_venue': 'Tous les écrans doivent être dans le même site.',
  'field.fingerprint_mismatch':
    'L’empreinte ne correspond pas à celle de l’appareil.',
  'field.binding_mismatch': 'L’entrée appartient à un autre appareil.',
  'field.time_skipped':
    'Cette heure n’existe pas, car l’horloge avance ce jour-là. Choisissez-en une autre.',
  'field.time_ambiguous': 'Choisissez laquelle des deux heures identiques.',
  'field.choose_one': 'Choisissez une option.',
  'field.file_type_not_allowed': 'Utilisez un fichier JPEG, PNG ou MP4.',
  'contact.label': 'Dernier contact',
  'contact.none': 'Aucun contact jusqu’à présent.',
  'contact.recent': 'Dernier contact\u00A0: {time}.',
  'contact.lost': 'Aucun contact depuis {time}.',
  'contact.online': 'Connecté',
  'contact.offline': 'Déconnecté',
  'venue.new': 'Nouveau site',
  'venue.create': 'Créer le site',
  'venue.none':
    'Il n’y a pas encore de site. Créez le premier pour ajouter des écrans et des avis.',
  'venue.noneAssigned':
    'Aucun site ne vous est attribué. Demandez à un administrateur.',
  'venue.views': 'Pages de {name}',
  'venue.notices': 'Avis',
  'venue.publications': 'Publications',
  'venue.screens': 'Écrans',
  'venue.settings': 'Paramètres',
  'venue.saved':
    'Paramètres enregistrés. Les écrans reçoivent les changements à leur prochaine synchronisation.',
  'venue.name': 'Nom du site',
  'venue.brandingName': 'Nom affiché sur les écrans',
  'venue.brandingHint': 'Apparaît en haut des écrans.',
  'venue.timeZone': 'Fuseau horaire',
  'venue.timeZoneHint':
    'S’applique à l’horloge des écrans, aux heures d’ouverture et aux publications.',
  'venue.locale': 'Langue des écrans',
  'venue.localeHint':
    'Elle est indépendante de la langue de cette console. Vos avis ne sont pas traduits.',
  'venue.hours': 'Heures d’ouverture',
  'venue.hoursHint':
    'En dehors de ces heures, les écrans n’affichent qu’un message neutre, même s’il y a des avis prioritaires.',
  'venue.hoursAlways': 'Toujours ouvert',
  'venue.hoursCustom': 'Heures par jour de la semaine',
  'venue.interval': 'Période {count}',
  'venue.day': 'Jour',
  'venue.opens': 'Ouverture',
  'venue.closes': 'Fermeture',
  'venue.addInterval': 'Ajouter une période',
  'venue.removeInterval': 'Retirer la période {count}',
  'venue.logo': 'Logo',
  'venue.logoHint':
    'Apparaît lorsqu’aucune campagne n’est diffusée. Choisissez une image de la médiathèque.',
  'venue.logoNone': 'Aucun logo',
  'venue.logoUpload': 'Envoyer une image sur la page des médias',
  'venue.zoneChange':
    'Les publications actuelles gardent le même instant, mais leur heure locale change. Corrigez celles qui doivent être décalées\u00A0:',
  'venue.zoneChangeItem': '{title}\u00A0: début le {before}, devient {after}',
  'screen.new': 'Nouvel écran',
  'screen.none': 'Il n’y a pas encore d’écran dans ce site.',
  'screen.rename': 'Renommer l’écran',
  'screen.placement': 'Emplacement de l’écran',
  'screen.placementHint':
    'Par exemple\u00A0: «\u00A0Ascenseur principal\u00A0».',
  'group.title': 'Groupes d’écrans',
  'group.explanation':
    'Un groupe sélectionne plusieurs écrans à la fois lors de la publication.',
  'group.new': 'Nouveau groupe',
  'group.none': 'Il n’y a pas encore de groupe.',
  'group.edit': 'Modifier le groupe',
  'group.editNamed': 'Modifier le groupe {name}',
  'group.removeNamed': 'Retirer le groupe {name}',
  'group.removeHelp':
    'Les écrans et les publications actuelles ne changent pas.',
  'group.name': 'Nom du groupe',
  'group.screens': 'Écrans du groupe',
  'pairing.device': 'Appareil',
  'pairing.noDevice': 'Aucun appareil n’est associé à cet écran.',
  'pairing.title': 'Associer un appareil',
  'pairing.replace': 'Remplacer l’appareil',
  'pairing.replaceWarning':
    'L’appareil actuel est dissocié lorsque vous confirmez le nouveau.',
  'pairing.queuedEvents': {
    one: '{count} enregistrement de lecture qu’il n’a pas encore envoyé sera perdu.',
    many: '{count} d’enregistrements de lecture qu’il n’a pas encore envoyés seront perdus.',
    other:
      '{count} enregistrements de lecture qu’il n’a pas encore envoyés seront perdus.',
  },
  'pairing.unknownEvents':
    'Il est sans contact et peut contenir des enregistrements de lecture non envoyés, qui seront perdus.',
  'pairing.step1': 'Créez un code ici.',
  'pairing.step2': 'Saisissez le code sur l’appareil.',
  'pairing.step3':
    'Comparez l’empreinte de l’appareil avec celle qui apparaît ici et confirmez.',
  'pairing.create': 'Créer un code',
  'pairing.newCode': 'Créer un autre code',
  'pairing.code': 'Code d’association\u00A0:',
  'pairing.validUntil': 'Valable jusqu’à {time}. Il ne sert qu’une fois.',
  'pairing.codeExpired': 'Le code a expiré. Créez-en un autre.',
  'pairing.waiting': 'Un appareil attend une confirmation',
  'pairing.compare':
    'L’appareil affiche-t-il la même empreinte\u00A0? Comparez tous les caractères.',
  'pairing.confirmBefore': 'Confirmez avant {time}.',
  'pairing.match': 'Elles sont identiques\u00A0: associer',
  'pairing.noMatch': 'Elles diffèrent\u00A0: refuser',
  'pairing.confirmed': 'L’appareil est associé.',
  'pairing.revoked': 'L’appareil est dissocié.',
  'pairing.fingerprint': 'Empreinte',
  'pairing.confirmedAt': 'Associé le',
  'pairing.claimedAt': 'Code utilisé le',
  'pairing.revokedAt': 'Dissocié le',
  'pairing.history': {
    one: '{count} appareil précédent',
    many: '{count} d’appareils précédents',
    other: '{count} appareils précédents',
  },
  'binding.current': 'Associé',
  'binding.revoked': 'Dissocié',
  'binding.expired': 'Non confirmé à temps',
  'binding.pending': 'En attente de confirmation',
  'revoke.action': 'Dissocier l’appareil',
  'revoke.actionNamed': 'Dissocier l’appareil de l’écran {name}',
  'revoke.title': 'Dissocier cet appareil\u00A0?',
  'revoke.confirm': 'Dissocier',
  'revoke.explanation':
    'Il perd l’accès immédiatement et ne peut pas être associé de nouveau sans un nouveau code.',
  'revoke.offline':
    'Un appareil déconnecté peut continuer à afficher le contenu déjà téléchargé jusqu’à la fin de sa validité, au plus 96 heures.',
  'revoke.lost': 'Perdu ou volé',
  'revoke.compromised': 'Compromis',
  'revoke.retired': 'Mis hors service',
  'revoke.other': 'Autre motif',
  'revoke.replaced': 'Remplacé',
  'media.library': 'Médiathèque',
  'media.none': 'Il n’y a pas encore de média.',
  'media.upload': 'Envoyer un média',
  'media.uploadAction': 'Envoyer le fichier',
  'media.file': 'Fichier',
  'media.fileHint':
    'JPEG, PNG ou MP4 de 100 Mio au maximum. Les clips de 60 secondes au plus sont lus sans son.',
  'media.rights': 'Droits d’utilisation',
  'media.rightsHint':
    'Après la fin des droits, aucun écran n’affiche le média. Cela ne peut pas être modifié ensuite.',
  'media.rightsUntil': 'Ils prennent fin à une date',
  'media.rightsNone': 'Sans date de fin',
  'media.rightsEnd': 'Fin des droits',
  'media.rightsEndAt': 'Droits jusqu’au {time}',
  'media.rightsEnded': 'Les droits d’utilisation ont pris fin',
  'media.progress': 'Envoi',
  'media.uploaded':
    'Fichier envoyé. Il apparaît dans la médiathèque et peut être utilisé une fois prêt.',
  'media.imageFrom': 'Image du {time}',
  'media.clipFrom': 'Clip du {time}',
  'media.size': 'Dimensions en pixels',
  'media.duration': 'Durée',
  'media.state.uploading': 'En attente du fichier',
  'media.state.processing': 'En cours de traitement',
  'media.state.ready': 'Prêt',
  'media.state.failed': 'Échec',
  'mediaError.source_mismatch':
    'Le fichier reçu diffère de celui qui a été envoyé. Envoyez-le de nouveau.',
  'mediaError.type_mismatch':
    'Le contenu ne correspond pas au type du fichier. Exportez-le de nouveau en JPEG, PNG ou MP4.',
  'mediaError.malformed_media':
    'Le fichier est endommagé. Exportez-le de nouveau.',
  'mediaError.unsupported_media':
    'Ce format n’est pas pris en charge. Exportez le clip en MP4 avec H.264.',
  'mediaError.dimensions_out_of_range':
    'La largeur ou la hauteur n’est pas acceptée. Utilisez des dimensions proches de celles de l’écran.',
  'mediaError.multiple_frames':
    'Les images animées ne sont pas acceptées. Envoyez une image fixe ou un MP4.',
  'mediaError.frame_rate_too_high':
    'Le clip a trop d’images par seconde. Exportez-le avec 30 au maximum.',
  'mediaError.duration_too_long': 'Le clip dure plus de 60 secondes.',
  'mediaError.processing_limit_exceeded':
    'Le fichier est trop complexe à traiter. Exportez une version plus simple.',
  'mediaError.rights_expired':
    'Les droits d’utilisation ont pris fin avant la fin du traitement.',
  'mediaError.processing_failed':
    'Le traitement a échoué. Envoyez de nouveau le fichier.',
  'mediaError.upload_expired':
    'Le fichier n’est pas arrivé à temps. Envoyez-le de nouveau.',
  'notice.new': 'Nouvel avis',
  'notice.none': 'Il n’y a pas encore d’avis dans ce site.',
  'notice.edit': 'Modifier l’avis',
  'notice.title': 'Titre',
  'notice.body': 'Texte',
  'notice.priority': 'Priorité',
  'notice.priority.normal': 'Normale',
  'notice.priority.priority': 'Prioritaire',
  'notice.priorityNormalHint':
    'Alterne avec les autres avis, à côté des campagnes.',
  'notice.priorityHint':
    'Occupe tout l’écran et interrompt tout le reste pendant les heures d’ouverture.',
  'notice.endHint': 'L’avis quitte les écrans à cette heure.',
  'notice.save': 'Enregistrer le brouillon',
  'notice.saved':
    'Brouillon enregistré le {time}. Les écrans ne changent pas avant la publication.',
  'notice.continue': 'Continuer vers la publication',
  'notice.draft': 'Brouillon',
  'notice.published': 'Publié',
  'notice.changesNotPublished': 'Modifications non publiées',
  'notice.correctionHint':
    'Cet avis est publié. Les écrans gardent le texte actuel jusqu’à la publication de la correction.',
  'campaign.new': 'Nouvelle campagne',
  'campaign.explanation':
    'Une campagne affiche une image ou un clip. Un administrateur doit l’approuver avant sa publication.',
  'campaign.none': 'Il n’y a pas encore de campagne.',
  'campaign.noneShown': 'Aucune campagne n’a été publiée dans vos sites.',
  'campaign.name': 'Nom de la campagne',
  'campaign.nameHint': 'Apparaît uniquement dans cette console.',
  'campaign.media': 'Image ou clip',
  'campaign.noMedia': 'Aucun média n’est prêt à être utilisé.',
  'campaign.position': 'Position dans la séquence',
  'campaign.positionHint': 'Les plus petits nombres apparaissent en premier.',
  'campaign.save': 'Enregistrer la campagne',
  'campaign.saveFirst': 'Enregistrez les modifications avant de continuer.',
  'campaign.saved':
    'Campagne enregistrée. Elle doit être approuvée avant d’être publiée.',
  'campaign.approved': 'Campagne approuvée.',
  'campaign.rejected': 'Campagne rejetée.',
  'campaign.noVenue': 'Créez un site pour voir l’aperçu.',
  'approval.pending': 'En attente d’approbation',
  'approval.pending.help':
    'Contrôlez le média, la période et l’aperçu. La décision ne vaut que pour cette version.',
  'approval.approved': 'Approuvée',
  'approval.approved.help':
    'Cette version peut être publiée. Toute modification nécessite une nouvelle approbation.',
  'approval.rejected': 'Rejetée',
  'approval.rejected.help':
    'Modifiez la campagne pour demander une autre décision.',
  'approval.approve': 'Approuver',
  'approval.reject': 'Rejeter',
  'approval.approveTitle': 'Approuver cette campagne\u00A0?',
  'approval.approveHelp':
    'Le média et la période enregistrés pourront être publiés. La décision est définitive.',
  'approval.rejectTitle': 'Rejeter cette campagne\u00A0?',
  'approval.rejectHelp':
    'Cette version ne pourra pas être publiée. La décision est définitive.',
  'preview.title': 'Aperçu',
  'preview.time': 'Heure de l’aperçu',
  'preview.screen': 'Écran de l’aperçu',
  'preview.venue': 'Site de l’aperçu',
  'preview.label': 'Écran le {time}\u00A0:',
  'preview.next': 'Avancer de 10 secondes',
  'preview.noTime': 'Choisissez une heure pour voir l’aperçu.',
  'preview.closed':
    'Le site est fermé à cette heure. Les écrans n’affichent qu’un message neutre.',
  'preview.notStarted': 'Le contenu n’a pas encore commencé à cette heure.',
  'preview.ended': 'Le contenu est déjà terminé à cette heure.',
  'preview.covered': 'Un autre avis prioritaire occupe l’écran en ce moment.',
  'preview.otherTurn':
    'C’est le tour d’un autre avis. Avancez pour voir celui-ci.',
  'preview.mediaOrder':
    'D’autres campagnes passent sur le même écran. L’ordre au moment exact dépend du début de la séquence.',
  'preview.explanation':
    'Utilise le même modèle et la même langue que les écrans de ce site, avec ce qui est déjà publié. Les clips sont figés et les données en direct ne sont pas incluses.',
  'media.choose': 'Choisir un fichier',
  'media.noFile': 'Aucun fichier choisi',
  'publish.title': 'Publier',
  'publish.edit': 'Revenir et modifier',
  'publish.venue': 'Site',
  'publish.chooseVenue': 'Choisissez un site',
  'publish.group': 'Sélectionner un groupe',
  'publish.groupHint':
    'Coche les écrans du groupe. Vous pouvez encore modifier la sélection.',
  'publish.noGroup': 'Aucun groupe',
  'publish.noScreens':
    'Ce site n’a pas d’écran. Demandez à un administrateur d’en ajouter un.',
  'publish.screens': 'Écrans',
  'publish.review': 'Vérifier',
  'publish.reviewTitle': 'Contrôlez avant de publier',
  'publish.content': 'Contenu',
  'publish.priority':
    'Cet avis est prioritaire. Il interrompt tout le reste sur ces écrans.',
  'publish.closed':
    'Le site est fermé au début. Le contenu n’apparaît qu’à l’ouverture.',
  'publish.offline': {
    one: '{count} écran est déconnecté et ne changera qu’au retour du contact\u00A0: {screens}.',
    many: '{count} d’écrans sont déconnectés et ne changeront qu’au retour du contact\u00A0: {screens}.',
    other:
      '{count} écrans sont déconnectés et ne changeront qu’au retour du contact\u00A0: {screens}.',
  },
  'publish.replaces': 'Cela remplace la publication actuelle de ce contenu.',
  'publish.removed': 'Le contenu quittera ces écrans\u00A0: {screens}.',
  'publish.added': 'Écrans ajoutés\u00A0: {screens}.',
  'publish.targets': {
    one: '{count} écran',
    many: '{count} d’écrans',
    other: '{count} écrans',
  },
  'publish.frozen':
    'La publication vaut exactement pour cette liste. Les changements ultérieurs d’un groupe ne la modifient pas.',
  'publish.conflicts':
    'Pendant la même période, cet écran affiche aussi\u00A0:',
  'publish.conflict': '{title}, du {start} au {end}',
  'publish.conflictPriority':
    '{title} (prioritaire, occupe tout l’écran), du {start} au {end}',
  'publish.confirm': {
    one: 'Publier sur {count} écran',
    many: 'Publier sur {count} d’écrans',
    other: 'Publier sur {count} écrans',
  },
  'publish.repeatHint':
    'Vous pouvez recommencer sans risque. Le contenu n’est pas publié deux fois.',
  'publication.none': 'Rien n’a été publié dans ce site.',
  'publication.view': 'Voir la publication actuelle',
  'publication.kind': 'Type',
  'publication.notice': 'Avis',
  'publication.campaign': 'Campagne',
  'publication.publishedAt': 'Publié le',
  'publication.endedAt': 'Terminé le',
  'publication.reason': 'Motif',
  'publication.current': 'En cours',
  'publication.scheduled': 'Programmée',
  'publication.over': 'Terminée',
  'publication.withdrawn': 'Retirée',
  'publication.replaced': 'Remplacée',
  'publication.withdrawnNow':
    'Le retrait est enregistré. Suivez ci-dessous quand chaque écran retire le contenu.',
  'publication.stale':
    'Cette page n’a pas pu être actualisée. Les états ci-dessous sont peut-être dépassés.',
  'publication.disconnected': {
    one: '{count} écran est déconnecté. Il peut afficher un ancien contenu jusqu’au retour du contact ou à la fin de sa validité.',
    many: '{count} d’écrans sont déconnectés. Ils peuvent afficher un ancien contenu jusqu’au retour du contact ou à la fin de leur validité.',
    other:
      '{count} écrans sont déconnectés. Ils peuvent afficher un ancien contenu jusqu’au retour du contact ou à la fin de leur validité.',
  },
  'publication.disconnectedRemoval': {
    one: '{count} écran déconnecté peut continuer à afficher ce contenu jusqu’à l’heure indiquée ci-dessous.',
    many: '{count} d’écrans déconnectés peuvent continuer à afficher ce contenu jusqu’à l’heure indiquée ci-dessous.',
    other:
      '{count} écrans déconnectés peuvent continuer à afficher ce contenu jusqu’à l’heure indiquée ci-dessous.',
  },
  'publication.correct': 'Corriger',
  'publication.openNotice': 'Ouvrir l’avis',
  'publication.openCampaign': 'Ouvrir la campagne',
  'publication.targets': 'État par écran',
  'publication.statusHelp':
    '«\u00A0Actif\u00A0» signifie que l’appareil a activé le contenu, pas que quelqu’un l’a vu.',
  'withdraw.action': 'Retirer',
  'withdraw.title': 'Retirer cette publication\u00A0?',
  'withdraw.explanation':
    'Les écrans connectés retirent le contenu sous peu. Les écrans déconnectés peuvent l’afficher jusqu’au retour du contact ou à la fin de leur validité.',
  'withdraw.confirm': 'Retirer des écrans',
  'withdraw.incorrect': 'Il est incorrect',
  'withdraw.outdated': 'Il est dépassé',
  'withdraw.cancelled': 'Il a été annulé',
  'withdraw.other': 'Autre motif',
  'delivery.pending': 'En attente',
  'delivery.pending.help': 'L’appareil n’a pas encore confirmé la réception.',
  'delivery.downloaded': 'Téléchargé',
  'delivery.downloaded.help':
    'L’appareil a le contenu, mais ne l’a pas encore activé.',
  'delivery.active': 'Actif',
  'delivery.active.help':
    'L’appareil a activé la programmation avec ce contenu.',
  'delivery.expired': 'Expiré',
  'delivery.expired.help':
    'La période ou la validité sur l’appareil a pris fin.',
  'delivery.failed': 'Échec',
  'delivery.failed.help': 'L’appareil n’a pas pu utiliser le contenu.',
  'delivery.activatedAt': 'Activé le',
  'delivery.showsUntil': 'Peut l’afficher hors ligne jusqu’au',
  'removal.pending': 'Retrait en attente',
  'removal.pending.help': 'L’écran peut encore afficher le contenu.',
  'removal.downloaded': 'Retrait reçu',
  'removal.downloaded.help':
    'L’appareil a reçu le retrait et l’appliquera sous peu.',
  'removal.active': 'Retiré',
  'removal.active.help':
    'L’appareil a activé une programmation sans ce contenu.',
  'removal.expired': 'N’est plus affiché',
  'removal.expired.help':
    'La période ou la validité sur l’appareil a pris fin.',
  'removal.failed': 'Échec du retrait',
  'removal.failed.help': 'L’écran peut encore afficher le contenu.',
  'targetError.no_device': 'Aucun appareil n’est associé à cet écran.',
  'targetError.lease_expired':
    'La validité sur l’appareil a pris fin sans renouvellement.',
  'targetError.insufficient-storage': 'L’appareil manque d’espace de stockage.',
  'targetError.storage-busy':
    'Le stockage de l’appareil est occupé. Il réessaiera.',
  'targetError.storage-unavailable':
    'L’appareil ne peut pas accéder à son stockage.',
  'targetError.storage-damaged': 'Le stockage de l’appareil est endommagé.',
  'targetError.clock-untrusted':
    'L’horloge de l’appareil n’est pas fiable. Vérifiez sa connexion.',
  'targetError.missing-asset':
    'L’appareil n’a pas pu télécharger tous les médias.',
  'targetError.corrupt-asset': 'Un média est arrivé endommagé sur l’appareil.',
  'targetError.unknown': 'L’appareil a signalé l’erreur {code}.',
  'member.invite': 'Inviter une personne',
  'member.edit': 'Modifier le membre',
  'member.editNamed': 'Modifier {name}',
  'member.removeNamed': 'Retirer {name}',
  'member.removeHelp':
    'La personne perd l’accès immédiatement. Ce qu’elle a publié reste sur les écrans.',
  'member.name': 'Nom',
  'member.nameHint': 'Apparaît dans cette liste et dans l’historique.',
  'member.role': 'Rôle',
  'member.you': 'vous',
  'member.allVenues': 'Tous',
  'member.noVenues': 'Aucun',
  'member.invited': 'Invitation en cours',
  'member.expired': 'Invitation expirée',
  'member.expiredHelp': 'Retirez cette invitation et créez-en une autre.',
  'member.invitationEnds': 'Invitation valable jusqu’au',
  'member.createLink': 'Créer un lien d’invitation',
  'member.linkTitle': 'Lien d’invitation pour {name}',
  'member.linkHelp':
    'Envoyez ce lien à la personne par un canal sûr. Il ne sert qu’une fois et n’est plus affiché ensuite.',
  'member.link': 'Lien d’invitation',
  'member.copy': 'Copier le lien',
  'member.copied': 'Lien copié.',
  'grant.title': 'Accès de l’assistance',
  'grant.explanation':
    'Permet à un opérateur de la plateforme de consulter les données de l’organisation, sans les modifier, pendant 24 heures au plus.',
  'grant.none': 'Aucun accès n’est ouvert.',
  'grant.new': 'Accorder un accès',
  'grant.create': 'Accorder',
  'grant.operatorId': 'Identifiant de l’opérateur',
  'grant.operatorIdHint':
    'L’opérateur trouve cet identifiant sur sa propre page.',
  'grant.endHint': 'Au plus 24 heures à partir de maintenant.',
  'grant.end': 'Mettre fin à l’accès',
  'grant.endTitle': 'Mettre fin à l’accès de l’assistance\u00A0?',
  'history.explanation':
    'Montre qui a modifié quoi et quand. Les textes des avis ne font pas partie de l’historique.',
  'history.action': 'Action',
  'history.all': 'Toutes',
  'history.person': 'Personne',
  'history.everyone': 'Toutes',
  'history.from': 'À partir du',
  'history.to': 'Avant le',
  'history.apply': 'Filtrer',
  'history.download': 'Télécharger en CSV',
  'history.none': 'Aucune entrée ne correspond au filtre.',
  'history.time': 'Heure',
  'history.target': 'Identifiant de l’élément',
  'history.operator': 'Opérateur de la plateforme {id}',
  'history.formerMember': 'Ancien membre {id}',
  'audit.access_grant.created': 'Accès de l’assistance accordé',
  'audit.access_grant.ended': 'Accès de l’assistance terminé',
  'audit.access_grant.used': 'Accès de l’assistance utilisé',
  'audit.asset.created': 'Média envoyé',
  'audit.binding.confirmed': 'Appareil associé',
  'audit.binding.revoked': 'Appareil dissocié',
  'audit.campaign.approved': 'Campagne approuvée',
  'audit.campaign.created': 'Campagne créée',
  'audit.campaign.rejected': 'Campagne rejetée',
  'audit.campaign.updated': 'Campagne modifiée',
  'audit.group.created': 'Groupe créé',
  'audit.group.removed': 'Groupe retiré',
  'audit.group.updated': 'Groupe modifié',
  'audit.invitation.accepted': 'Invitation acceptée',
  'audit.invitation.reissued': 'Invitation renouvelée',
  'audit.membership.created': 'Personne invitée',
  'audit.membership.removed': 'Membre retiré',
  'audit.membership.updated': 'Membre modifié',
  'audit.notice.created': 'Avis créé',
  'audit.notice.updated': 'Avis modifié',
  'audit.organization.created': 'Organisation créée',
  'audit.pairing.created': 'Code d’association créé',
  'audit.publication.created': 'Contenu publié',
  'audit.publication.withdrawn': 'Publication retirée',
  'audit.screen.created': 'Écran créé',
  'audit.screen.updated': 'Écran modifié',
  'audit.venue.created': 'Site créé',
  'audit.venue.updated': 'Site modifié',
  'operator.title': 'Exploitation de la plateforme',
  'operator.readOnly':
    'Accès temporaire de l’assistance\u00A0: vous pouvez consulter les données, mais pas les modifier.',
  'operator.ownId': 'Votre identifiant d’opérateur',
  'operator.ownIdHelp':
    'Un administrateur a besoin de cet identifiant pour vous donner accès à une organisation.',
  'operator.organizations': 'Organisations',
  'operator.organization': 'Organisation',
  'operator.none': 'Il n’y a pas encore d’organisation.',
  'operator.createdAt': 'Créée le',
  'operator.newOrganization': 'Nouvelle organisation',
  'operator.create': 'Créer l’organisation',
  'operator.organizationName': 'Nom de l’organisation',
  'operator.administratorName': 'Nom du premier administrateur',
  'operator.reissue': 'Renouveler la première invitation',
  'operator.reissueNamed': 'Renouveler la première invitation de {name}',
  'operator.devices': 'Appareils',
  'operator.noDevices': 'Aucun appareil n’est associé.',
  'operator.generationBehind': 'Compteur en retard sur l’appareil',
  'operator.generations': 'Génération active / émise',
  'operator.queuedEvents': 'Enregistrements de lecture en file',
} as const satisfies Catalog;
