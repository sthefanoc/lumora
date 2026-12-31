import type { Catalog } from '../messages.ts';

export default {
  'common.loading': 'Cargando…',
  'common.retry': 'Reintentar',
  'common.home': 'Ir al inicio',
  'common.cancel': 'Cancelar',
  'common.save': 'Guardar',
  'common.edit': 'Editar',
  'common.remove': 'Quitar',
  'common.back': 'Volver',
  'common.more': 'Mostrar más',
  'common.working': '(espere…)',
  'signIn.title': 'Inicie sesión en Lumora',
  'signIn.explanation':
    'Gestione lo que muestran sus pantallas. Iniciará sesión en la página de su proveedor de identidad.',
  'signIn.action': 'Iniciar sesión',
  'signIn.failed': 'No se pudo iniciar sesión',
  'signIn.renewed': 'Ha vuelto a iniciar sesión',
  'signIn.closeWindow': 'Cierre esta ventana y continúe en la anterior.',
  'signIn.expired': 'Su sesión ha terminado',
  'signIn.expiredHelp':
    'Vuelva a iniciar sesión en una ventana nueva para continuar. No se pierde nada de lo que escribió aquí.',
  'signIn.again': 'Volver a iniciar sesión',
  'session.language': 'Idioma',
  'session.signOut': 'Cerrar sesión',
  'mfa.title': 'Confirme su identidad',
  'mfa.explanation':
    'Los administradores y operadores deben iniciar sesión con autenticación multifactor (MFA). Vuelva a iniciar sesión y complete el segundo paso.',
  'mfa.action': 'Iniciar sesión con MFA',
  'invitation.title': 'Invitación a Lumora',
  'invitation.signIn':
    'Primero inicie sesión con la cuenta que usará en Lumora. Después podrá aceptar la invitación.',
  'invitation.explanation':
    'Al aceptar, su cuenta pasa a formar parte de la organización que envió la invitación.',
  'invitation.accept': 'Aceptar invitación',
  'invitation.otherPerson': 'Cerrar sesión y usar otra cuenta',
  'invitation.incomplete':
    'El enlace de invitación está incompleto. Copie el enlace completo y vuelva a abrirlo.',
  'invitation.invalid':
    'Esta invitación ya no es válida. Puede haber caducado o ya se ha usado. Pida una nueva a quien le invitó.',
  'home.choose': '¿Qué quiere abrir?',
  'home.noAccess': 'Todavía no tiene acceso',
  'home.noAccessHelp':
    'Pida a un administrador de su organización un enlace de invitación y ábralo en este navegador.',
  'notFound.title': 'Página no encontrada',
  'notFound.explanation':
    'La dirección es incorrecta o no tiene acceso a esta página.',
  'nav.skip': 'Ir al contenido',
  'nav.label': 'Principal',
  'nav.switch': 'Cambiar',
  'nav.venues': 'Locales',
  'nav.campaigns': 'Campañas',
  'nav.media': 'Medios',
  'nav.members': 'Miembros',
  'nav.history': 'Historial',
  'role.administrator': 'Administrador',
  'role.administrator.help':
    'Gestiona todo en la organización y necesita MFA para iniciar sesión.',
  'role.editor': 'Editor',
  'role.editor.help': 'Escribe y publica avisos en los locales asignados.',
  'role.operator': 'Operador de la plataforma',
  'form.characters': '{used} de {limit} caracteres.',
  'form.leave':
    'Hay cambios sin guardar. ¿Salir de esta página y descartarlos?',
  'form.loadLatest': 'Cargar la versión actual',
  'form.loadLatestHint': 'Esto reemplaza lo que escribió.',
  'time.starts': 'Inicio',
  'time.ends': 'Fin',
  'time.zone': 'Zona horaria: {zone}.',
  'time.repeated':
    'El reloj se atrasa este día y esta hora ocurre dos veces. ¿Cuál de ellas?',
  'time.first': 'La primera ({offset})',
  'time.second': 'La segunda ({offset})',
  'error.label': 'Error:',
  'error.field': '{field}: {problem}',
  'error.requestId': 'Código para el soporte: {id}',
  'error.popup':
    'El navegador bloqueó la ventana nueva. Permita las ventanas emergentes para este sitio e inténtelo de nuevo.',
  'error.signIn':
    'El proveedor de identidad no confirmó el inicio de sesión. Inténtelo de nuevo.',
  'error.transfer':
    'El archivo no llegó al almacenamiento. Compruebe la conexión y vuelva a subirlo.',
  'error.unreachable':
    'El servicio no respondió. Compruebe la conexión e inténtelo de nuevo.',
  'error.rateLimitedFor': {
    one: 'Demasiadas solicitudes. Inténtelo de nuevo en {count} segundo.',
    many: 'Demasiadas solicitudes. Inténtelo de nuevo en {count} de segundos.',
    other: 'Demasiadas solicitudes. Inténtelo de nuevo en {count} segundos.',
  },
  'error.malformed_request':
    'La solicitud estaba incompleta. Recargue la página e inténtelo de nuevo.',
  'error.binding_revoked': 'Este dispositivo se ha desvinculado.',
  'error.invalid_token': 'Su sesión ya no es válida. Vuelva a iniciar sesión.',
  'error.binding_pending': 'Este dispositivo todavía espera confirmación.',
  'error.forbidden': 'No tiene permiso para hacer esto.',
  'error.mfa_required':
    'Inicie sesión con autenticación multifactor (MFA) para continuar.',
  'error.manifest_not_available':
    'Todavía no hay programación para este dispositivo.',
  'error.not_found': 'Esto no existe o no tiene acceso.',
  'error.already_decided':
    'Otra persona ya decidió sobre esta campaña. Recargue la página para ver la decisión.',
  'error.already_member': 'Su cuenta ya forma parte de esta organización.',
  'error.approval_required': 'La campaña debe aprobarse antes de publicarse.',
  'error.asset_not_publishable':
    'El medio no se puede publicar. No está listo o sus derechos de uso han terminado.',
  'error.binding_not_pending':
    'Esta vinculación ya no espera confirmación. Cree un código nuevo.',
  'error.idempotency_key_reused':
    'Esta solicitud ya se usó para otra acción. Recargue la página e inténtelo de nuevo.',
  'error.invitation_not_expired':
    'La invitación actual todavía es válida. Solo se puede crear otra cuando caduque.',
  'error.last_administrator':
    'La organización necesita al menos un administrador activo.',
  'error.organization_has_member':
    'La organización ya tiene un miembro, que puede invitar a otras personas.',
  'error.public_key_in_use':
    'La clave de este dispositivo ya está en uso. Restablezca el dispositivo y vincúlelo de nuevo.',
  'error.publication_ended': 'Esta publicación ya ha terminado.',
  'error.schedule_full':
    'Una de las pantallas ya tiene demasiadas publicaciones. Retire una antes de publicar otra.',
  'error.upload_incomplete':
    'El archivo no se subió por completo. Vuelva a subirlo.',
  'error.upload_limit_reached':
    'Su organización tiene demasiadas subidas en espera. Espere a que se procesen e inténtelo de nuevo.',
  'error.target_group_changed':
    'El grupo de pantallas cambió durante su revisión. Compruebe la lista actual y confirme de nuevo.',
  'error.version_mismatch':
    'Otra persona cambió esto después de que usted abriera la página. No se guardó nada.',
  'error.payload_too_large': 'El contenido enviado es demasiado grande.',
  'error.unsupported_media_type': 'El servidor no acepta este formato.',
  'error.invalid_request': 'Corrija los campos indicados.',
  'error.organization_required': 'Elija primero una organización.',
  'error.if_match_required':
    'Falta la versión que usted editó. Recargue la página e inténtelo de nuevo.',
  'error.rate_limited':
    'Demasiadas solicitudes. Espere un momento e inténtelo de nuevo.',
  'error.internal_error': 'Algo salió mal. Inténtelo de nuevo.',
  'error.identity_provider_unavailable':
    'El proveedor de identidad no está disponible. Inténtelo de nuevo en unos instantes.',
  'error.storage_unavailable':
    'El almacenamiento no está disponible. Inténtelo de nuevo en unos instantes.',
  'field.required': 'Complete este campo.',
  'field.invalid_value': 'Este valor no es válido.',
  'field.too_short': 'Rellene este campo o use un valor mayor.',
  'field.too_long': 'El valor es demasiado largo o grande.',
  'field.unknown_field': 'Este campo no se acepta.',
  'field.duplicate_value': 'Un valor aparece más de una vez.',
  'field.control_character_not_allowed':
    'El texto contiene caracteres invisibles no permitidos. Escríbalo en lugar de pegarlo.',
  'field.markup_not_allowed': 'Use solo texto sin formato, sin HTML.',
  'field.text_overflow':
    'El texto no cabe en la pantalla. Acórtelo o use menos líneas.',
  'field.must_be_future': 'Elija una hora en el futuro.',
  'field.end_not_after_start': 'El fin debe ser posterior al inicio.',
  'field.outside_approved_interval':
    'Manténgase dentro del período aprobado de la campaña.',
  'field.exceeds_24_hours': 'El máximo son 24 horas.',
  'field.exceeds_100_mib': 'El archivo supera los 100 MiB.',
  'field.administrator_has_all_venues':
    'Un administrador ya tiene acceso a todos los locales.',
  'field.orientation_not_available': 'Por ahora solo hay pantallas verticales.',
  'field.reference_not_found': 'Este elemento ya no existe o no tiene acceso.',
  'field.asset_not_publishable':
    'El medio no está listo o sus derechos de uso han terminado.',
  'field.asset_type_not_allowed':
    'Este tipo de medio no sirve aquí. Use una imagen.',
  'field.different_venue': 'Todas las pantallas deben ser del mismo local.',
  'field.fingerprint_mismatch':
    'La huella digital no coincide con la del dispositivo.',
  'field.binding_mismatch': 'El registro pertenece a otro dispositivo.',
  'field.time_skipped':
    'Esta hora no existe, porque el reloj se adelanta este día. Elija otra.',
  'field.time_ambiguous': 'Elija cuál de las dos horas iguales.',
  'field.choose_one': 'Elija una opción.',
  'field.file_type_not_allowed': 'Use un archivo JPEG, PNG o MP4.',
  'contact.label': 'Último contacto',
  'contact.none': 'Sin contacto hasta ahora.',
  'contact.recent': 'Último contacto: {time}.',
  'contact.lost': 'Sin contacto desde {time}.',
  'contact.online': 'Conectada',
  'contact.offline': 'Desconectada',
  'venue.new': 'Nuevo local',
  'venue.create': 'Crear local',
  'venue.none':
    'Todavía no hay locales. Cree el primero para agregar pantallas y avisos.',
  'venue.noneAssigned':
    'No tiene ningún local asignado. Pídaselo a un administrador.',
  'venue.views': 'Páginas de {name}',
  'venue.notices': 'Avisos',
  'venue.publications': 'Publicaciones',
  'venue.screens': 'Pantallas',
  'venue.settings': 'Configuración',
  'venue.saved':
    'Configuración guardada. Las pantallas reciben los cambios en la próxima sincronización.',
  'venue.name': 'Nombre del local',
  'venue.brandingName': 'Nombre que muestran las pantallas',
  'venue.brandingHint': 'Aparece en la parte superior de las pantallas.',
  'venue.timeZone': 'Zona horaria',
  'venue.timeZoneHint':
    'Se aplica al reloj de las pantallas, al horario de funcionamiento y a las publicaciones.',
  'venue.locale': 'Idioma de las pantallas',
  'venue.localeHint':
    'Es independiente del idioma de esta consola. Sus avisos no se traducen.',
  'venue.hours': 'Horario de funcionamiento',
  'venue.hoursHint':
    'Fuera de este horario las pantallas muestran solo un mensaje neutro, aunque haya avisos prioritarios.',
  'venue.hoursAlways': 'Siempre abierto',
  'venue.hoursCustom': 'Horario por día de la semana',
  'venue.interval': 'Período {count}',
  'venue.day': 'Día',
  'venue.opens': 'Abre',
  'venue.closes': 'Cierra',
  'venue.addInterval': 'Agregar período',
  'venue.removeInterval': 'Quitar período {count}',
  'venue.logo': 'Logotipo',
  'venue.logoHint':
    'Aparece cuando no se muestra ninguna campaña. Elija una imagen de la biblioteca de medios.',
  'venue.logoNone': 'Sin logotipo',
  'venue.logoUpload': 'Subir una imagen en la página de medios',
  'venue.zoneChange':
    'Las publicaciones actuales mantienen el mismo instante, pero su hora local cambia. Corrija las que deban moverse:',
  'venue.zoneChangeItem': '{title}: comienza el {before}, pasa a ser {after}',
  'screen.new': 'Nueva pantalla',
  'screen.none': 'Todavía no hay pantallas en este local.',
  'screen.rename': 'Cambiar el nombre de la pantalla',
  'screen.placement': 'Ubicación de la pantalla',
  'screen.placementHint': 'Por ejemplo: «Ascensor principal».',
  'group.title': 'Grupos de pantallas',
  'group.explanation':
    'Un grupo selecciona varias pantallas a la vez al publicar.',
  'group.new': 'Nuevo grupo',
  'group.none': 'Todavía no hay grupos.',
  'group.edit': 'Editar grupo',
  'group.editNamed': 'Editar grupo {name}',
  'group.removeNamed': 'Quitar grupo {name}',
  'group.removeHelp': 'Las pantallas y las publicaciones actuales no cambian.',
  'group.name': 'Nombre del grupo',
  'group.screens': 'Pantallas del grupo',
  'pairing.device': 'Dispositivo',
  'pairing.noDevice': 'Ningún dispositivo está vinculado a esta pantalla.',
  'pairing.title': 'Vincular un dispositivo',
  'pairing.replace': 'Reemplazar el dispositivo',
  'pairing.replaceWarning':
    'El dispositivo actual se desvincula cuando confirma el nuevo.',
  'pairing.queuedEvents': {
    one: 'Se perderá {count} registro de reproducción que aún no ha enviado.',
    many: 'Se perderán {count} de registros de reproducción que aún no ha enviado.',
    other:
      'Se perderán {count} registros de reproducción que aún no ha enviado.',
  },
  'pairing.unknownEvents':
    'Está sin contacto y puede tener registros de reproducción sin enviar, que se perderán.',
  'pairing.step1': 'Cree un código aquí.',
  'pairing.step2': 'Introduzca el código en el dispositivo.',
  'pairing.step3':
    'Compare la huella digital del dispositivo con la que aparece aquí y confirme.',
  'pairing.create': 'Crear código',
  'pairing.newCode': 'Crear otro código',
  'pairing.code': 'Código de vinculación:',
  'pairing.validUntil': 'Válido hasta {time}. Funciona una sola vez.',
  'pairing.codeExpired': 'El código ha caducado. Cree otro.',
  'pairing.waiting': 'Un dispositivo espera confirmación',
  'pairing.compare':
    '¿El dispositivo muestra la misma huella digital? Compare todos los caracteres.',
  'pairing.confirmBefore': 'Confirme antes de {time}.',
  'pairing.match': 'Coinciden: vincular',
  'pairing.noMatch': 'Son diferentes: rechazar',
  'pairing.confirmed': 'El dispositivo se ha vinculado.',
  'pairing.revoked': 'El dispositivo se ha desvinculado.',
  'pairing.fingerprint': 'Huella digital',
  'pairing.confirmedAt': 'Vinculado el',
  'pairing.claimedAt': 'Código usado el',
  'pairing.revokedAt': 'Desvinculado el',
  'pairing.history': {
    one: '{count} dispositivo anterior',
    many: '{count} de dispositivos anteriores',
    other: '{count} dispositivos anteriores',
  },
  'binding.current': 'Vinculado',
  'binding.revoked': 'Desvinculado',
  'binding.expired': 'No confirmado a tiempo',
  'binding.pending': 'Espera confirmación',
  'revoke.action': 'Desvincular dispositivo',
  'revoke.actionNamed': 'Desvincular dispositivo de la pantalla {name}',
  'revoke.title': '¿Desvincular este dispositivo?',
  'revoke.confirm': 'Desvincular',
  'revoke.explanation':
    'Pierde el acceso de inmediato y no se puede volver a vincular sin un código nuevo.',
  'revoke.offline':
    'Un dispositivo desconectado puede seguir mostrando el contenido ya descargado hasta el fin de su vigencia, como máximo 96 horas.',
  'revoke.lost': 'Perdido o robado',
  'revoke.compromised': 'Comprometido',
  'revoke.retired': 'Fuera de uso',
  'revoke.other': 'Otro motivo',
  'revoke.replaced': 'Reemplazado',
  'media.library': 'Biblioteca',
  'media.none': 'Todavía no hay medios.',
  'media.upload': 'Subir medios',
  'media.uploadAction': 'Subir archivo',
  'media.file': 'Archivo',
  'media.fileHint':
    'JPEG, PNG o MP4 de hasta 100 MiB. Los clips de hasta 60 segundos se reproducen sin sonido.',
  'media.rights': 'Derechos de uso',
  'media.rightsHint':
    'Cuando terminen los derechos, ninguna pantalla mostrará el medio. Esto no se puede cambiar después.',
  'media.rightsUntil': 'Terminan en una fecha',
  'media.rightsNone': 'Sin fecha de fin',
  'media.rightsEnd': 'Fin de los derechos',
  'media.rightsEndAt': 'Derechos hasta {time}',
  'media.rightsEnded': 'Los derechos de uso han terminado',
  'media.progress': 'Subiendo',
  'media.uploaded':
    'Archivo subido. Aparece en la biblioteca y se puede usar cuando esté listo.',
  'media.imageFrom': 'Imagen del {time}',
  'media.clipFrom': 'Clip del {time}',
  'media.size': 'Tamaño en píxeles',
  'media.duration': 'Duración',
  'media.state.uploading': 'Esperando el archivo',
  'media.state.processing': 'En proceso',
  'media.state.ready': 'Listo',
  'media.state.failed': 'Falló',
  'mediaError.source_mismatch':
    'El archivo recibido es diferente del enviado. Vuelva a subirlo.',
  'mediaError.type_mismatch':
    'El contenido no corresponde al tipo de archivo. Expórtelo de nuevo como JPEG, PNG o MP4.',
  'mediaError.malformed_media': 'El archivo está dañado. Expórtelo de nuevo.',
  'mediaError.unsupported_media':
    'Este formato no es compatible. Exporte el clip como MP4 con H.264.',
  'mediaError.dimensions_out_of_range':
    'El ancho o la altura no se acepta. Use un tamaño cercano al de la pantalla.',
  'mediaError.multiple_frames':
    'No se aceptan imágenes animadas. Suba una imagen fija o un MP4.',
  'mediaError.frame_rate_too_high':
    'El clip tiene demasiados fotogramas por segundo. Expórtelo con 30 como máximo.',
  'mediaError.duration_too_long': 'El clip dura más de 60 segundos.',
  'mediaError.processing_limit_exceeded':
    'El archivo es demasiado complejo para procesarlo. Exporte una versión más sencilla.',
  'mediaError.rights_expired':
    'Los derechos de uso terminaron antes de completar el proceso.',
  'mediaError.processing_failed':
    'El proceso falló. Vuelva a subir el archivo.',
  'mediaError.upload_expired':
    'El archivo no llegó a tiempo. Vuelva a subirlo.',
  'notice.new': 'Nuevo aviso',
  'notice.none': 'Todavía no hay avisos en este local.',
  'notice.edit': 'Editar aviso',
  'notice.title': 'Título',
  'notice.body': 'Texto',
  'notice.priority': 'Prioridad',
  'notice.priority.normal': 'Normal',
  'notice.priority.priority': 'Prioritario',
  'notice.priorityNormalHint':
    'Se alterna con los demás avisos, junto a las campañas.',
  'notice.priorityHint':
    'Ocupa toda la pantalla e interrumpe todo lo demás durante el horario de funcionamiento.',
  'notice.endHint': 'El aviso desaparece de las pantallas a esta hora.',
  'notice.save': 'Guardar borrador',
  'notice.saved':
    'Borrador guardado el {time}. Las pantallas no cambian hasta que publique.',
  'notice.continue': 'Continuar para publicar',
  'notice.draft': 'Borrador',
  'notice.published': 'Publicado',
  'notice.changesNotPublished': 'Cambios sin publicar',
  'notice.correctionHint':
    'Este aviso está publicado. Las pantallas mantienen el texto actual hasta que publique la corrección.',
  'campaign.new': 'Nueva campaña',
  'campaign.explanation':
    'Una campaña muestra una imagen o un clip. Un administrador debe aprobarla antes de publicarla.',
  'campaign.none': 'Todavía no hay campañas.',
  'campaign.noneShown': 'No se ha publicado ninguna campaña en sus locales.',
  'campaign.name': 'Nombre de la campaña',
  'campaign.nameHint': 'Solo aparece en esta consola.',
  'campaign.media': 'Imagen o clip',
  'campaign.noMedia': 'No hay medios listos para usar.',
  'campaign.position': 'Posición en la secuencia',
  'campaign.positionHint': 'Los números menores aparecen primero.',
  'campaign.save': 'Guardar campaña',
  'campaign.saveFirst': 'Guarde los cambios antes de continuar.',
  'campaign.saved':
    'Campaña guardada. Necesita aprobación antes de publicarse.',
  'campaign.approved': 'Campaña aprobada.',
  'campaign.rejected': 'Campaña rechazada.',
  'campaign.noVenue': 'Cree un local para ver la vista previa.',
  'approval.pending': 'Espera aprobación',
  'approval.pending.help':
    'Compruebe el medio, el período y la vista previa. La decisión vale solo para esta versión.',
  'approval.approved': 'Aprobada',
  'approval.approved.help':
    'Esta versión se puede publicar. Cualquier cambio necesita una nueva aprobación.',
  'approval.rejected': 'Rechazada',
  'approval.rejected.help': 'Modifique la campaña para pedir otra decisión.',
  'approval.approve': 'Aprobar',
  'approval.reject': 'Rechazar',
  'approval.approveTitle': '¿Aprobar esta campaña?',
  'approval.approveHelp':
    'El medio y el período guardados se podrán publicar. La decisión no se puede deshacer.',
  'approval.rejectTitle': '¿Rechazar esta campaña?',
  'approval.rejectHelp':
    'Esta versión no se podrá publicar. La decisión no se puede deshacer.',
  'preview.title': 'Vista previa',
  'preview.time': 'Hora de la vista previa',
  'preview.screen': 'Pantalla de la vista previa',
  'preview.venue': 'Local de la vista previa',
  'preview.label': 'Pantalla el {time}:',
  'preview.next': 'Avanzar 10 segundos',
  'preview.noTime': 'Elija una hora para ver la vista previa.',
  'preview.closed':
    'El local está cerrado a esta hora. Las pantallas muestran solo un mensaje neutro.',
  'preview.notStarted': 'El contenido aún no ha comenzado a esta hora.',
  'preview.ended': 'El contenido ya ha terminado a esta hora.',
  'preview.covered': 'Otro aviso prioritario ocupa la pantalla ahora.',
  'preview.otherTurn': 'Es el turno de otro aviso. Avance para ver este.',
  'preview.mediaOrder':
    'Otras campañas pasan en la misma pantalla. El orden en el momento exacto depende de cuándo empezó la secuencia.',
  'preview.explanation':
    'Usa la misma plantilla y el mismo idioma que las pantallas de este local, con lo que ya está publicado. Los clips aparecen detenidos y no se incluyen datos en directo.',
  'media.choose': 'Elegir archivo',
  'media.noFile': 'Ningún archivo elegido',
  'publish.title': 'Publicar',
  'publish.edit': 'Volver y editar',
  'publish.venue': 'Local',
  'publish.chooseVenue': 'Elija un local',
  'publish.group': 'Seleccionar un grupo',
  'publish.groupHint':
    'Marca las pantallas del grupo. Todavía puede cambiar la selección.',
  'publish.noGroup': 'Ningún grupo',
  'publish.noScreens':
    'Este local no tiene pantallas. Pida a un administrador que agregue una.',
  'publish.screens': 'Pantallas',
  'publish.review': 'Revisar',
  'publish.reviewTitle': 'Compruebe antes de publicar',
  'publish.content': 'Contenido',
  'publish.priority':
    'Este aviso es prioritario. Interrumpe todo lo demás en estas pantallas.',
  'publish.closed':
    'El local está cerrado al inicio. El contenido solo aparece cuando abra.',
  'publish.offline': {
    one: '{count} pantalla está desconectada y solo cambiará cuando recupere el contacto: {screens}.',
    many: '{count} de pantallas están desconectadas y solo cambiarán cuando recuperen el contacto: {screens}.',
    other:
      '{count} pantallas están desconectadas y solo cambiarán cuando recuperen el contacto: {screens}.',
  },
  'publish.replaces': 'Esto reemplaza la publicación actual de este contenido.',
  'publish.removed': 'El contenido desaparecerá de estas pantallas: {screens}.',
  'publish.added': 'Pantallas añadidas: {screens}.',
  'publish.targets': {
    one: '{count} pantalla',
    many: '{count} de pantallas',
    other: '{count} pantallas',
  },
  'publish.frozen':
    'La publicación se aplica exactamente a esta lista. Los cambios posteriores en un grupo no la afectan.',
  'publish.conflicts': 'En el mismo período esta pantalla también muestra:',
  'publish.conflict': '{title}, del {start} al {end}',
  'publish.conflictPriority':
    '{title} (prioritario, ocupa toda la pantalla), del {start} al {end}',
  'publish.confirm': {
    one: 'Publicar en {count} pantalla',
    many: 'Publicar en {count} de pantallas',
    other: 'Publicar en {count} pantallas',
  },
  'publish.repeatHint':
    'Puede repetirlo sin riesgo. El contenido no se publica dos veces.',
  'publication.none': 'No se ha publicado nada en este local.',
  'publication.view': 'Ver la publicación actual',
  'publication.kind': 'Tipo',
  'publication.notice': 'Aviso',
  'publication.campaign': 'Campaña',
  'publication.publishedAt': 'Publicado el',
  'publication.endedAt': 'Finalizado el',
  'publication.reason': 'Motivo',
  'publication.current': 'Vigente',
  'publication.scheduled': 'Programada',
  'publication.over': 'Finalizada',
  'publication.withdrawn': 'Retirada',
  'publication.replaced': 'Reemplazada',
  'publication.withdrawnNow':
    'La retirada quedó registrada. Vea abajo cuándo cada pantalla quita el contenido.',
  'publication.stale':
    'No se pudo actualizar esta página. Los estados de abajo pueden estar desactualizados.',
  'publication.disconnected': {
    one: '{count} pantalla está desconectada. Puede mostrar contenido antiguo hasta que recupere el contacto o termine su vigencia.',
    many: '{count} de pantallas están desconectadas. Pueden mostrar contenido antiguo hasta que recuperen el contacto o termine su vigencia.',
    other:
      '{count} pantallas están desconectadas. Pueden mostrar contenido antiguo hasta que recuperen el contacto o termine su vigencia.',
  },
  'publication.disconnectedRemoval': {
    one: '{count} pantalla desconectada puede seguir mostrando este contenido hasta la hora indicada abajo.',
    many: '{count} de pantallas desconectadas pueden seguir mostrando este contenido hasta la hora indicada abajo.',
    other:
      '{count} pantallas desconectadas pueden seguir mostrando este contenido hasta la hora indicada abajo.',
  },
  'publication.correct': 'Corregir',
  'publication.openNotice': 'Abrir aviso',
  'publication.openCampaign': 'Abrir campaña',
  'publication.targets': 'Estado por pantalla',
  'publication.statusHelp':
    '«Activo» significa que el dispositivo activó el contenido, no que alguien lo haya visto.',
  'withdraw.action': 'Retirar',
  'withdraw.title': '¿Retirar esta publicación?',
  'withdraw.explanation':
    'Las pantallas conectadas quitan el contenido en breve. Las desconectadas pueden mostrarlo hasta que recuperen el contacto o termine su vigencia.',
  'withdraw.confirm': 'Retirar de las pantallas',
  'withdraw.incorrect': 'Es incorrecto',
  'withdraw.outdated': 'Está desactualizado',
  'withdraw.cancelled': 'Se canceló',
  'withdraw.other': 'Otro motivo',
  'delivery.pending': 'Pendiente',
  'delivery.pending.help': 'El dispositivo aún no ha confirmado la recepción.',
  'delivery.downloaded': 'Descargado',
  'delivery.downloaded.help':
    'El dispositivo tiene el contenido, pero aún no lo ha activado.',
  'delivery.active': 'Activo',
  'delivery.active.help':
    'El dispositivo activó la programación con este contenido.',
  'delivery.expired': 'Caducado',
  'delivery.expired.help':
    'El período o la vigencia en el dispositivo ha terminado.',
  'delivery.failed': 'Falló',
  'delivery.failed.help': 'El dispositivo no pudo usar el contenido.',
  'delivery.activatedAt': 'Activado el',
  'delivery.showsUntil': 'Puede mostrarlo sin conexión hasta',
  'removal.pending': 'Retirada pendiente',
  'removal.pending.help': 'La pantalla todavía puede mostrar el contenido.',
  'removal.downloaded': 'Retirada recibida',
  'removal.downloaded.help':
    'El dispositivo recibió la retirada y la aplicará en breve.',
  'removal.active': 'Retirado',
  'removal.active.help':
    'El dispositivo activó una programación sin este contenido.',
  'removal.expired': 'Ya no se muestra',
  'removal.expired.help':
    'El período o la vigencia en el dispositivo ha terminado.',
  'removal.failed': 'Falló la retirada',
  'removal.failed.help': 'La pantalla todavía puede mostrar el contenido.',
  'targetError.no_device': 'Ningún dispositivo está vinculado a esta pantalla.',
  'targetError.lease_expired':
    'La vigencia en el dispositivo terminó sin renovarse.',
  'targetError.insufficient-storage':
    'El dispositivo se quedó sin espacio de almacenamiento.',
  'targetError.storage-busy':
    'El almacenamiento del dispositivo está ocupado. Lo intentará de nuevo.',
  'targetError.storage-unavailable':
    'El dispositivo no puede acceder a su almacenamiento.',
  'targetError.storage-damaged':
    'El almacenamiento del dispositivo está dañado.',
  'targetError.clock-untrusted':
    'El reloj del dispositivo no es fiable. Compruebe su conexión.',
  'targetError.missing-asset':
    'El dispositivo no pudo descargar todos los medios.',
  'targetError.corrupt-asset': 'Un medio llegó dañado al dispositivo.',
  'targetError.unknown': 'El dispositivo informó del error {code}.',
  'member.invite': 'Invitar a una persona',
  'member.edit': 'Editar miembro',
  'member.editNamed': 'Editar a {name}',
  'member.removeNamed': 'Quitar a {name}',
  'member.removeHelp':
    'La persona pierde el acceso de inmediato. Lo que publicó permanece en las pantallas.',
  'member.name': 'Nombre',
  'member.nameHint': 'Aparece en esta lista y en el historial.',
  'member.role': 'Función',
  'member.you': 'usted',
  'member.allVenues': 'Todos',
  'member.noVenues': 'Ninguno',
  'member.invited': 'Invitación abierta',
  'member.expired': 'Invitación caducada',
  'member.expiredHelp': 'Quite esta invitación y cree otra.',
  'member.invitationEnds': 'Invitación válida hasta',
  'member.createLink': 'Crear enlace de invitación',
  'member.linkTitle': 'Enlace de invitación para {name}',
  'member.linkHelp':
    'Envíe este enlace a la persona por un canal seguro. Funciona una vez y no se vuelve a mostrar.',
  'member.link': 'Enlace de invitación',
  'member.copy': 'Copiar enlace',
  'member.copied': 'Enlace copiado.',
  'grant.title': 'Acceso de soporte',
  'grant.explanation':
    'Permite que un operador de la plataforma vea, sin modificar, los datos de la organización durante un máximo de 24 horas.',
  'grant.none': 'No hay ningún acceso abierto.',
  'grant.new': 'Conceder acceso',
  'grant.create': 'Conceder',
  'grant.operatorId': 'ID del operador',
  'grant.operatorIdHint': 'El operador encuentra este ID en su propia página.',
  'grant.endHint': 'Como máximo 24 horas a partir de ahora.',
  'grant.end': 'Finalizar acceso',
  'grant.endTitle': '¿Finalizar el acceso de soporte?',
  'history.explanation':
    'Muestra quién cambió qué y cuándo. Los textos de los avisos no forman parte del historial.',
  'history.action': 'Acción',
  'history.all': 'Todas',
  'history.person': 'Persona',
  'history.everyone': 'Todas',
  'history.from': 'Desde',
  'history.to': 'Antes de',
  'history.apply': 'Filtrar',
  'history.download': 'Descargar CSV',
  'history.none': 'Ningún registro coincide con el filtro.',
  'history.time': 'Hora',
  'history.target': 'ID del elemento',
  'history.operator': 'Operador de la plataforma {id}',
  'history.formerMember': 'Antiguo miembro {id}',
  'audit.access_grant.created': 'Acceso de soporte concedido',
  'audit.access_grant.ended': 'Acceso de soporte finalizado',
  'audit.access_grant.used': 'Acceso de soporte usado',
  'audit.asset.created': 'Medio subido',
  'audit.binding.confirmed': 'Dispositivo vinculado',
  'audit.binding.revoked': 'Dispositivo desvinculado',
  'audit.campaign.approved': 'Campaña aprobada',
  'audit.campaign.created': 'Campaña creada',
  'audit.campaign.rejected': 'Campaña rechazada',
  'audit.campaign.updated': 'Campaña modificada',
  'audit.group.created': 'Grupo creado',
  'audit.group.removed': 'Grupo quitado',
  'audit.group.updated': 'Grupo modificado',
  'audit.invitation.accepted': 'Invitación aceptada',
  'audit.invitation.reissued': 'Invitación renovada',
  'audit.membership.created': 'Persona invitada',
  'audit.membership.removed': 'Miembro quitado',
  'audit.membership.updated': 'Miembro modificado',
  'audit.notice.created': 'Aviso creado',
  'audit.notice.updated': 'Aviso modificado',
  'audit.organization.created': 'Organización creada',
  'audit.pairing.created': 'Código de vinculación creado',
  'audit.publication.created': 'Contenido publicado',
  'audit.publication.withdrawn': 'Publicación retirada',
  'audit.screen.created': 'Pantalla creada',
  'audit.screen.updated': 'Pantalla modificada',
  'audit.venue.created': 'Local creado',
  'audit.venue.updated': 'Local modificado',
  'operator.title': 'Operación de la plataforma',
  'operator.readOnly':
    'Acceso temporal de soporte: puede ver los datos, pero no modificarlos.',
  'operator.ownId': 'Su ID de operador',
  'operator.ownIdHelp':
    'Un administrador necesita este ID para darle acceso a la organización.',
  'operator.organizations': 'Organizaciones',
  'operator.organization': 'Organización',
  'operator.none': 'Todavía no hay organizaciones.',
  'operator.createdAt': 'Creada el',
  'operator.newOrganization': 'Nueva organización',
  'operator.create': 'Crear organización',
  'operator.organizationName': 'Nombre de la organización',
  'operator.administratorName': 'Nombre del primer administrador',
  'operator.reissue': 'Renovar la primera invitación',
  'operator.reissueNamed': 'Renovar la primera invitación de {name}',
  'operator.devices': 'Dispositivos',
  'operator.noDevices': 'No hay ningún dispositivo vinculado.',
  'operator.generationBehind': 'Contador atrasado respecto al dispositivo',
  'operator.generations': 'Generación activa / emitida',
  'operator.queuedEvents': 'Registros de reproducción en cola',
} as const satisfies Catalog;
