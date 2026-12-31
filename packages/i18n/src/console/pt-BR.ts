import type { Catalog } from '../messages.ts';

export default {
  'common.loading': 'Carregando…',
  'common.retry': 'Tentar novamente',
  'common.home': 'Ir para o início',
  'common.cancel': 'Cancelar',
  'common.save': 'Salvar',
  'common.edit': 'Editar',
  'common.remove': 'Remover',
  'common.back': 'Voltar',
  'common.more': 'Mostrar mais',
  'common.working': '(aguarde…)',
  'signIn.title': 'Entre no Lumora',
  'signIn.explanation':
    'Gerencie o que suas telas mostram. Você entrará na página do provedor de identidade da sua organização.',
  'signIn.action': 'Entrar',
  'signIn.failed': 'Não foi possível entrar',
  'signIn.renewed': 'Você entrou novamente',
  'signIn.closeWindow': 'Feche esta janela e continue na anterior.',
  'signIn.expired': 'Sua sessão terminou',
  'signIn.expiredHelp':
    'Entre novamente em uma nova janela para continuar. O que você digitou aqui não se perde.',
  'signIn.again': 'Entrar novamente',
  'session.language': 'Idioma',
  'session.signOut': 'Sair',
  'mfa.title': 'Confirme sua identidade',
  'mfa.explanation':
    'Administradores e operadores precisam entrar com autenticação multifator (MFA). Entre novamente e conclua a segunda etapa.',
  'mfa.action': 'Entrar com MFA',
  'invitation.title': 'Convite para o Lumora',
  'invitation.signIn':
    'Entre primeiro com a conta que você usará no Lumora. Depois você poderá aceitar o convite.',
  'invitation.explanation':
    'Ao aceitar, sua conta passa a fazer parte da organização que enviou o convite.',
  'invitation.accept': 'Aceitar convite',
  'invitation.otherPerson': 'Sair e usar outra conta',
  'invitation.incomplete':
    'O link do convite está incompleto. Copie o link inteiro e abra-o novamente.',
  'invitation.invalid':
    'Este convite não é mais válido. Ele pode ter expirado ou já ter sido usado. Peça um novo a quem convidou você.',
  'home.choose': 'O que você quer abrir?',
  'home.noAccess': 'Você ainda não tem acesso',
  'home.noAccessHelp':
    'Peça a um administrador da sua organização um link de convite e abra-o neste navegador.',
  'notFound.title': 'Página não encontrada',
  'notFound.explanation':
    'O endereço está errado ou você não tem acesso a esta página.',
  'nav.skip': 'Ir para o conteúdo',
  'nav.label': 'Principal',
  'nav.switch': 'Trocar',
  'nav.venues': 'Locais',
  'nav.campaigns': 'Campanhas',
  'nav.media': 'Mídia',
  'nav.members': 'Membros',
  'nav.history': 'Histórico',
  'role.administrator': 'Administrador',
  'role.administrator.help':
    'Gerencia tudo na organização e precisa de MFA para entrar.',
  'role.editor': 'Editor',
  'role.editor.help': 'Escreve e publica avisos nos locais atribuídos.',
  'role.operator': 'Operador da plataforma',
  'form.characters': '{used} de {limit} caracteres.',
  'form.leave': 'Há alterações não salvas. Sair desta página e descartá-las?',
  'form.loadLatest': 'Carregar a versão atual',
  'form.loadLatestHint': 'Isso substitui o que você digitou.',
  'time.starts': 'Início',
  'time.ends': 'Fim',
  'time.zone': 'Fuso horário: {zone}.',
  'time.repeated':
    'O relógio volta neste dia e este horário acontece duas vezes. Qual deles?',
  'time.first': 'O primeiro ({offset})',
  'time.second': 'O segundo ({offset})',
  'error.label': 'Erro:',
  'error.field': '{field}: {problem}',
  'error.requestId': 'Código para o suporte: {id}',
  'error.popup':
    'O navegador bloqueou a nova janela. Permita janelas pop-up para este site e tente novamente.',
  'error.signIn':
    'O provedor de identidade não confirmou a entrada. Tente novamente.',
  'error.transfer':
    'O arquivo não chegou ao armazenamento. Verifique a conexão e envie-o novamente.',
  'error.unreachable':
    'O serviço não respondeu. Verifique a conexão e tente novamente.',
  'error.rateLimitedFor': {
    one: 'Muitas solicitações. Tente novamente em {count} segundo.',
    many: 'Muitas solicitações. Tente novamente em {count} de segundos.',
    other: 'Muitas solicitações. Tente novamente em {count} segundos.',
  },
  'error.malformed_request':
    'A solicitação estava incompleta. Recarregue a página e tente novamente.',
  'error.binding_revoked': 'Este dispositivo foi desvinculado.',
  'error.invalid_token': 'Sua sessão não é mais válida. Entre novamente.',
  'error.binding_pending': 'Este dispositivo ainda aguarda confirmação.',
  'error.forbidden': 'Você não tem permissão para fazer isso.',
  'error.mfa_required':
    'Entre com autenticação multifator (MFA) para continuar.',
  'error.manifest_not_available':
    'Ainda não há programação para este dispositivo.',
  'error.not_found': 'Isto não existe ou você não tem acesso.',
  'error.already_decided':
    'Outra pessoa já decidiu sobre esta campanha. Recarregue a página para ver a decisão.',
  'error.already_member': 'Sua conta já faz parte desta organização.',
  'error.approval_required':
    'A campanha precisa ser aprovada antes de ser publicada.',
  'error.asset_not_publishable':
    'A mídia não pode ser publicada. Ela não está pronta ou os direitos de uso terminaram.',
  'error.binding_not_pending':
    'Este vínculo não aguarda mais confirmação. Crie um novo código.',
  'error.idempotency_key_reused':
    'Esta solicitação já foi usada para outra ação. Recarregue a página e tente novamente.',
  'error.invitation_not_expired':
    'O convite atual ainda é válido. Um novo só é possível depois que ele expirar.',
  'error.last_administrator':
    'A organização precisa de pelo menos um administrador ativo.',
  'error.organization_has_member':
    'A organização já tem um membro, que pode convidar outras pessoas.',
  'error.public_key_in_use':
    'A chave deste dispositivo já está em uso. Restaure o dispositivo e vincule-o novamente.',
  'error.publication_ended': 'Esta publicação já terminou.',
  'error.schedule_full':
    'Uma das telas já tem publicações demais. Retire uma antes de publicar outra.',
  'error.upload_incomplete':
    'O arquivo não foi enviado por completo. Envie-o novamente.',
  'error.upload_limit_reached':
    'Sua organização tem envios demais em espera. Aguarde o processamento e tente novamente.',
  'error.target_group_changed':
    'O grupo de telas mudou enquanto você revisava. Confira a lista atual e confirme novamente.',
  'error.version_mismatch':
    'Outra pessoa alterou isto depois que você abriu a página. Nada foi salvo.',
  'error.payload_too_large': 'O conteúdo enviado é grande demais.',
  'error.unsupported_media_type': 'O servidor não aceita este formato.',
  'error.invalid_request': 'Corrija os campos indicados.',
  'error.organization_required': 'Escolha uma organização primeiro.',
  'error.if_match_required':
    'Falta a versão que você editou. Recarregue a página e tente novamente.',
  'error.rate_limited':
    'Muitas solicitações. Aguarde um momento e tente novamente.',
  'error.internal_error': 'Algo deu errado. Tente novamente.',
  'error.identity_provider_unavailable':
    'O provedor de identidade não está disponível. Tente novamente em instantes.',
  'error.storage_unavailable':
    'O armazenamento não está disponível. Tente novamente em instantes.',
  'field.required': 'Preencha este campo.',
  'field.invalid_value': 'Este valor não é válido.',
  'field.too_short': 'Preencha este campo ou use um valor maior.',
  'field.too_long': 'O valor é longo ou grande demais.',
  'field.unknown_field': 'Este campo não é aceito.',
  'field.duplicate_value': 'Um valor aparece mais de uma vez.',
  'field.control_character_not_allowed':
    'O texto contém caracteres invisíveis não permitidos. Digite-o novamente em vez de colar.',
  'field.markup_not_allowed': 'Use apenas texto simples, sem HTML.',
  'field.text_overflow':
    'O texto não cabe na tela. Encurte-o ou use menos linhas.',
  'field.must_be_future': 'Escolha um horário no futuro.',
  'field.end_not_after_start': 'O fim deve ser depois do início.',
  'field.outside_approved_interval':
    'Fique dentro do período aprovado da campanha.',
  'field.exceeds_24_hours': 'O máximo são 24 horas.',
  'field.exceeds_100_mib': 'O arquivo tem mais de 100 MiB.',
  'field.administrator_has_all_venues':
    'Um administrador já tem acesso a todos os locais.',
  'field.orientation_not_available': 'Por enquanto só há telas verticais.',
  'field.reference_not_found':
    'Este item não existe mais ou você não tem acesso.',
  'field.asset_not_publishable':
    'A mídia não está pronta ou os direitos de uso terminaram.',
  'field.asset_type_not_allowed':
    'Este tipo de mídia não serve aqui. Use uma imagem.',
  'field.different_venue': 'Todas as telas devem ser do mesmo local.',
  'field.fingerprint_mismatch':
    'A impressão digital não corresponde à do dispositivo.',
  'field.binding_mismatch': 'O registro pertence a outro dispositivo.',
  'field.time_skipped':
    'Este horário não existe, porque o relógio avança neste dia. Escolha outro.',
  'field.time_ambiguous': 'Escolha qual dos dois horários iguais.',
  'field.choose_one': 'Escolha uma opção.',
  'field.file_type_not_allowed': 'Use um arquivo JPEG, PNG ou MP4.',
  'contact.label': 'Último contato',
  'contact.none': 'Nenhum contato até agora.',
  'contact.recent': 'Último contato: {time}.',
  'contact.lost': 'Sem contato desde {time}.',
  'contact.online': 'Conectada',
  'contact.offline': 'Desconectada',
  'venue.new': 'Novo local',
  'venue.create': 'Criar local',
  'venue.none':
    'Ainda não há locais. Crie o primeiro para adicionar telas e avisos.',
  'venue.noneAssigned':
    'Nenhum local foi atribuído a você. Peça a um administrador.',
  'venue.views': 'Páginas de {name}',
  'venue.notices': 'Avisos',
  'venue.publications': 'Publicações',
  'venue.screens': 'Telas',
  'venue.settings': 'Configurações',
  'venue.saved':
    'Configurações salvas. As telas recebem as mudanças na próxima sincronização.',
  'venue.name': 'Nome do local',
  'venue.brandingName': 'Nome exibido nas telas',
  'venue.brandingHint': 'Aparece no topo das telas.',
  'venue.timeZone': 'Fuso horário',
  'venue.timeZoneHint':
    'Vale para o relógio das telas, os horários de funcionamento e as publicações.',
  'venue.locale': 'Idioma das telas',
  'venue.localeHint':
    'É independente do idioma deste console. Seus avisos não são traduzidos.',
  'venue.hours': 'Horário de funcionamento',
  'venue.hoursHint':
    'Fora deste horário as telas mostram apenas uma mensagem neutra, mesmo quando há avisos prioritários.',
  'venue.hoursAlways': 'Sempre aberto',
  'venue.hoursCustom': 'Horários por dia da semana',
  'venue.interval': 'Período {count}',
  'venue.day': 'Dia',
  'venue.opens': 'Abre',
  'venue.closes': 'Fecha',
  'venue.addInterval': 'Adicionar período',
  'venue.removeInterval': 'Remover período {count}',
  'venue.logo': 'Logotipo',
  'venue.logoHint':
    'Aparece quando nenhuma campanha está em exibição. Escolha uma imagem da biblioteca de mídia.',
  'venue.logoNone': 'Sem logotipo',
  'venue.logoUpload': 'Enviar uma imagem na página de mídia',
  'venue.zoneChange':
    'As publicações atuais mantêm o mesmo instante, mas o relógio local delas muda. Corrija as que devem mudar de instante:',
  'venue.zoneChangeItem': '{title}: início em {before}, passa a ser {after}',
  'screen.new': 'Nova tela',
  'screen.none': 'Ainda não há telas neste local.',
  'screen.rename': 'Renomear tela',
  'screen.placement': 'Posição da tela',
  'screen.placementHint': 'Por exemplo: “Elevador social”.',
  'group.title': 'Grupos de telas',
  'group.explanation':
    'Um grupo seleciona várias telas de uma vez ao publicar.',
  'group.new': 'Novo grupo',
  'group.none': 'Ainda não há grupos.',
  'group.edit': 'Editar grupo',
  'group.editNamed': 'Editar grupo {name}',
  'group.removeNamed': 'Remover grupo {name}',
  'group.removeHelp': 'As telas e as publicações atuais não mudam.',
  'group.name': 'Nome do grupo',
  'group.screens': 'Telas do grupo',
  'pairing.device': 'Dispositivo',
  'pairing.noDevice': 'Nenhum dispositivo está vinculado a esta tela.',
  'pairing.title': 'Vincular um dispositivo',
  'pairing.replace': 'Substituir o dispositivo',
  'pairing.replaceWarning':
    'O dispositivo atual é desvinculado quando você confirma o novo.',
  'pairing.queuedEvents': {
    one: '{count} registro de reprodução que ele ainda não enviou será perdido.',
    many: '{count} de registros de reprodução que ele ainda não enviou serão perdidos.',
    other:
      '{count} registros de reprodução que ele ainda não enviou serão perdidos.',
  },
  'pairing.unknownEvents':
    'Ele está sem contato e pode ter registros de reprodução não enviados, que serão perdidos.',
  'pairing.step1': 'Crie um código aqui.',
  'pairing.step2': 'Digite o código no dispositivo.',
  'pairing.step3':
    'Compare a impressão digital do dispositivo com a que aparece aqui e confirme.',
  'pairing.create': 'Criar código',
  'pairing.newCode': 'Criar outro código',
  'pairing.code': 'Código de vinculação:',
  'pairing.validUntil': 'Válido até {time}. Funciona uma vez.',
  'pairing.codeExpired': 'O código expirou. Crie outro.',
  'pairing.waiting': 'Um dispositivo aguarda confirmação',
  'pairing.compare':
    'O dispositivo mostra a mesma impressão digital? Compare todos os caracteres.',
  'pairing.confirmBefore': 'Confirme até {time}.',
  'pairing.match': 'São iguais: vincular',
  'pairing.noMatch': 'São diferentes: recusar',
  'pairing.confirmed': 'O dispositivo foi vinculado.',
  'pairing.revoked': 'O dispositivo foi desvinculado.',
  'pairing.fingerprint': 'Impressão digital',
  'pairing.confirmedAt': 'Vinculado em',
  'pairing.claimedAt': 'Código usado em',
  'pairing.revokedAt': 'Desvinculado em',
  'pairing.history': {
    one: '{count} dispositivo anterior',
    many: '{count} de dispositivos anteriores',
    other: '{count} dispositivos anteriores',
  },
  'binding.current': 'Vinculado',
  'binding.revoked': 'Desvinculado',
  'binding.expired': 'Não confirmado a tempo',
  'binding.pending': 'Aguarda confirmação',
  'revoke.action': 'Desvincular dispositivo',
  'revoke.actionNamed': 'Desvincular dispositivo da tela {name}',
  'revoke.title': 'Desvincular este dispositivo?',
  'revoke.confirm': 'Desvincular',
  'revoke.explanation':
    'Ele perde o acesso imediatamente e não pode ser vinculado de novo sem um novo código.',
  'revoke.offline':
    'Um dispositivo desconectado pode continuar mostrando o conteúdo já baixado até o fim da validade, no máximo 96 horas.',
  'revoke.lost': 'Perdido ou roubado',
  'revoke.compromised': 'Comprometido',
  'revoke.retired': 'Fora de uso',
  'revoke.other': 'Outro motivo',
  'revoke.replaced': 'Substituído',
  'media.library': 'Biblioteca',
  'media.none': 'Ainda não há mídia.',
  'media.upload': 'Enviar mídia',
  'media.uploadAction': 'Enviar arquivo',
  'media.file': 'Arquivo',
  'media.fileHint':
    'JPEG, PNG ou MP4 de até 100 MiB. Vídeos de até 60 segundos são exibidos sem som.',
  'media.rights': 'Direitos de uso',
  'media.rightsHint':
    'Depois do fim dos direitos nenhuma tela mostra a mídia. Isso não pode ser alterado depois.',
  'media.rightsUntil': 'Terminam em uma data',
  'media.rightsNone': 'Sem data de término',
  'media.rightsEnd': 'Fim dos direitos',
  'media.rightsEndAt': 'Direitos até {time}',
  'media.rightsEnded': 'Os direitos de uso terminaram',
  'media.progress': 'Enviando',
  'media.uploaded':
    'Arquivo enviado. Ele aparece na biblioteca e pode ser usado quando estiver pronto.',
  'media.imageFrom': 'Imagem de {time}',
  'media.clipFrom': 'Vídeo de {time}',
  'media.size': 'Tamanho em pixels',
  'media.duration': 'Duração',
  'media.state.uploading': 'Aguardando o arquivo',
  'media.state.processing': 'Em processamento',
  'media.state.ready': 'Pronta',
  'media.state.failed': 'Falhou',
  'mediaError.source_mismatch':
    'O arquivo recebido é diferente do enviado. Envie-o novamente.',
  'mediaError.type_mismatch':
    'O conteúdo não corresponde ao tipo do arquivo. Exporte-o novamente como JPEG, PNG ou MP4.',
  'mediaError.malformed_media':
    'O arquivo está danificado. Exporte-o novamente.',
  'mediaError.unsupported_media':
    'Este formato não é aceito. Exporte o vídeo como MP4 com H.264.',
  'mediaError.dimensions_out_of_range':
    'A largura ou a altura não é aceita. Use um tamanho próximo ao da tela.',
  'mediaError.multiple_frames':
    'Imagens animadas não são aceitas. Envie uma imagem estática ou um MP4.',
  'mediaError.frame_rate_too_high':
    'O vídeo tem quadros por segundo demais. Exporte-o com no máximo 30.',
  'mediaError.duration_too_long': 'O vídeo tem mais de 60 segundos.',
  'mediaError.processing_limit_exceeded':
    'O arquivo é complexo demais para ser processado. Exporte uma versão mais simples.',
  'mediaError.rights_expired':
    'Os direitos de uso terminaram antes do fim do processamento.',
  'mediaError.processing_failed':
    'O processamento falhou. Envie o arquivo novamente.',
  'mediaError.upload_expired':
    'O arquivo não chegou a tempo. Envie-o novamente.',
  'notice.new': 'Novo aviso',
  'notice.none': 'Ainda não há avisos neste local.',
  'notice.edit': 'Editar aviso',
  'notice.title': 'Título',
  'notice.body': 'Texto',
  'notice.priority': 'Prioridade',
  'notice.priority.normal': 'Normal',
  'notice.priority.priority': 'Prioritário',
  'notice.priorityNormalHint':
    'Alterna com os outros avisos, ao lado das campanhas.',
  'notice.priorityHint':
    'Ocupa a tela inteira e interrompe todo o resto durante o horário de funcionamento.',
  'notice.endHint': 'O aviso sai das telas neste horário.',
  'notice.save': 'Salvar rascunho',
  'notice.saved':
    'Rascunho salvo em {time}. As telas não mudam até você publicar.',
  'notice.continue': 'Continuar para publicar',
  'notice.draft': 'Rascunho',
  'notice.published': 'Publicado',
  'notice.changesNotPublished': 'Alterações não publicadas',
  'notice.correctionHint':
    'Este aviso está publicado. As telas mantêm o texto atual até você publicar a correção.',
  'campaign.new': 'Nova campanha',
  'campaign.explanation':
    'Uma campanha mostra uma imagem ou um vídeo. Um administrador precisa aprová-la antes da publicação.',
  'campaign.none': 'Ainda não há campanhas.',
  'campaign.noneShown': 'Nenhuma campanha foi publicada nos seus locais.',
  'campaign.name': 'Nome da campanha',
  'campaign.nameHint': 'Só aparece neste console.',
  'campaign.media': 'Imagem ou vídeo',
  'campaign.noMedia': 'Nenhuma mídia está pronta para uso.',
  'campaign.position': 'Posição na sequência',
  'campaign.positionHint': 'Números menores aparecem primeiro.',
  'campaign.save': 'Salvar campanha',
  'campaign.saveFirst': 'Salve as alterações antes de continuar.',
  'campaign.saved':
    'Campanha salva. Ela precisa de aprovação antes da publicação.',
  'campaign.approved': 'Campanha aprovada.',
  'campaign.rejected': 'Campanha rejeitada.',
  'campaign.noVenue': 'Crie um local para ver a prévia.',
  'approval.pending': 'Aguarda aprovação',
  'approval.pending.help':
    'Confira a mídia, o período e a prévia. A decisão vale só para esta versão.',
  'approval.approved': 'Aprovada',
  'approval.approved.help':
    'Esta versão pode ser publicada. Qualquer alteração precisa de uma nova aprovação.',
  'approval.rejected': 'Rejeitada',
  'approval.rejected.help': 'Altere a campanha para pedir outra decisão.',
  'approval.approve': 'Aprovar',
  'approval.reject': 'Rejeitar',
  'approval.approveTitle': 'Aprovar esta campanha?',
  'approval.approveHelp':
    'A mídia e o período salvos poderão ser publicados. A decisão não pode ser desfeita.',
  'approval.rejectTitle': 'Rejeitar esta campanha?',
  'approval.rejectHelp':
    'Esta versão não poderá ser publicada. A decisão não pode ser desfeita.',
  'preview.title': 'Prévia',
  'preview.time': 'Horário da prévia',
  'preview.screen': 'Tela da prévia',
  'preview.venue': 'Local da prévia',
  'preview.label': 'Tela em {time}:',
  'preview.next': 'Avançar 10 segundos',
  'preview.noTime': 'Escolha um horário para ver a prévia.',
  'preview.closed':
    'O local está fechado neste horário. As telas mostram só uma mensagem neutra.',
  'preview.notStarted': 'O conteúdo ainda não começou neste horário.',
  'preview.ended': 'O conteúdo já terminou neste horário.',
  'preview.covered': 'Outro aviso prioritário ocupa a tela agora.',
  'preview.otherTurn': 'Agora é a vez de outro aviso. Avance para ver este.',
  'preview.mediaOrder':
    'Outras campanhas passam na mesma tela. A ordem no momento exato depende de quando a sequência começou.',
  'preview.explanation':
    'Usa o mesmo modelo e o mesmo idioma das telas deste local, com o que já está publicado. Vídeos aparecem parados e dados ao vivo não são incluídos.',
  'media.choose': 'Escolher arquivo',
  'media.noFile': 'Nenhum arquivo escolhido',
  'publish.title': 'Publicar',
  'publish.edit': 'Voltar e editar',
  'publish.venue': 'Local',
  'publish.chooseVenue': 'Escolha um local',
  'publish.group': 'Selecionar um grupo',
  'publish.groupHint':
    'Marca as telas do grupo. Você ainda pode mudar a seleção.',
  'publish.noGroup': 'Nenhum grupo',
  'publish.noScreens':
    'Este local não tem telas. Peça a um administrador que adicione uma.',
  'publish.screens': 'Telas',
  'publish.review': 'Revisar',
  'publish.reviewTitle': 'Confira antes de publicar',
  'publish.content': 'Conteúdo',
  'publish.priority':
    'Este aviso é prioritário. Ele interrompe todo o resto nestas telas.',
  'publish.closed':
    'O local está fechado no início. O conteúdo só aparece quando ele abrir.',
  'publish.offline': {
    one: '{count} tela está desconectada e só mudará quando voltar a ter contato: {screens}.',
    many: '{count} de telas estão desconectadas e só mudarão quando voltarem a ter contato: {screens}.',
    other:
      '{count} telas estão desconectadas e só mudarão quando voltarem a ter contato: {screens}.',
  },
  'publish.replaces': 'Isto substitui a publicação atual deste conteúdo.',
  'publish.removed': 'O conteúdo sairá destas telas: {screens}.',
  'publish.added': 'Telas acrescentadas: {screens}.',
  'publish.targets': {
    one: '{count} tela',
    many: '{count} de telas',
    other: '{count} telas',
  },
  'publish.frozen':
    'A publicação vale exatamente para esta lista. Mudanças posteriores em um grupo não a alteram.',
  'publish.conflicts': 'No mesmo período, esta tela também mostra:',
  'publish.conflict': '{title}, de {start} até {end}',
  'publish.conflictPriority':
    '{title} (prioritário, ocupa a tela inteira), de {start} até {end}',
  'publish.confirm': {
    one: 'Publicar em {count} tela',
    many: 'Publicar em {count} de telas',
    other: 'Publicar em {count} telas',
  },
  'publish.repeatHint':
    'Você pode repetir com segurança. O conteúdo não será publicado duas vezes.',
  'publication.none': 'Nada foi publicado neste local.',
  'publication.view': 'Ver a publicação atual',
  'publication.kind': 'Tipo',
  'publication.notice': 'Aviso',
  'publication.campaign': 'Campanha',
  'publication.publishedAt': 'Publicado em',
  'publication.endedAt': 'Encerrado em',
  'publication.reason': 'Motivo',
  'publication.current': 'Em vigor',
  'publication.scheduled': 'Programada',
  'publication.over': 'Encerrada',
  'publication.withdrawn': 'Retirada',
  'publication.replaced': 'Substituída',
  'publication.withdrawnNow':
    'A retirada foi registrada. Acompanhe abaixo quando cada tela remove o conteúdo.',
  'publication.stale':
    'Não foi possível atualizar esta página. Os estados abaixo podem estar desatualizados.',
  'publication.disconnected': {
    one: '{count} tela está desconectada. Ela pode mostrar conteúdo antigo até voltar a ter contato ou até o fim da validade.',
    many: '{count} de telas estão desconectadas. Elas podem mostrar conteúdo antigo até voltarem a ter contato ou até o fim da validade.',
    other:
      '{count} telas estão desconectadas. Elas podem mostrar conteúdo antigo até voltarem a ter contato ou até o fim da validade.',
  },
  'publication.disconnectedRemoval': {
    one: '{count} tela desconectada pode continuar mostrando este conteúdo até o horário indicado abaixo.',
    many: '{count} de telas desconectadas podem continuar mostrando este conteúdo até o horário indicado abaixo.',
    other:
      '{count} telas desconectadas podem continuar mostrando este conteúdo até o horário indicado abaixo.',
  },
  'publication.correct': 'Corrigir',
  'publication.openNotice': 'Abrir aviso',
  'publication.openCampaign': 'Abrir campanha',
  'publication.targets': 'Estado por tela',
  'publication.statusHelp':
    '“Ativo” significa que o dispositivo ativou o conteúdo, não que alguém o viu.',
  'withdraw.action': 'Retirar',
  'withdraw.title': 'Retirar esta publicação?',
  'withdraw.explanation':
    'As telas conectadas removem o conteúdo em instantes. As desconectadas podem mostrá-lo até voltarem a ter contato ou até o fim da validade.',
  'withdraw.confirm': 'Retirar das telas',
  'withdraw.incorrect': 'Está incorreto',
  'withdraw.outdated': 'Está desatualizado',
  'withdraw.cancelled': 'Foi cancelado',
  'withdraw.other': 'Outro motivo',
  'delivery.pending': 'Pendente',
  'delivery.pending.help': 'O dispositivo ainda não confirmou o recebimento.',
  'delivery.downloaded': 'Baixado',
  'delivery.downloaded.help':
    'O dispositivo tem o conteúdo, mas ainda não o ativou.',
  'delivery.active': 'Ativo',
  'delivery.active.help':
    'O dispositivo ativou a programação com este conteúdo.',
  'delivery.expired': 'Expirado',
  'delivery.expired.help': 'O período ou a validade no dispositivo terminou.',
  'delivery.failed': 'Falhou',
  'delivery.failed.help': 'O dispositivo não conseguiu usar o conteúdo.',
  'delivery.activatedAt': 'Ativado em',
  'delivery.showsUntil': 'Pode mostrar sem conexão até',
  'removal.pending': 'Remoção pendente',
  'removal.pending.help': 'A tela ainda pode mostrar o conteúdo.',
  'removal.downloaded': 'Remoção recebida',
  'removal.downloaded.help':
    'O dispositivo recebeu a remoção e vai aplicá-la em instantes.',
  'removal.active': 'Removido',
  'removal.active.help':
    'O dispositivo ativou uma programação sem este conteúdo.',
  'removal.expired': 'Não é mais exibido',
  'removal.expired.help': 'O período ou a validade no dispositivo terminou.',
  'removal.failed': 'Falha na remoção',
  'removal.failed.help': 'A tela ainda pode mostrar o conteúdo.',
  'targetError.no_device': 'Nenhum dispositivo está vinculado a esta tela.',
  'targetError.lease_expired':
    'A validade do conteúdo no dispositivo terminou sem renovação.',
  'targetError.insufficient-storage':
    'O dispositivo está sem espaço de armazenamento.',
  'targetError.storage-busy':
    'O armazenamento do dispositivo está ocupado. Ele tentará novamente.',
  'targetError.storage-unavailable':
    'O dispositivo não consegue acessar seu armazenamento.',
  'targetError.storage-damaged':
    'O armazenamento do dispositivo está danificado.',
  'targetError.clock-untrusted':
    'O relógio do dispositivo não é confiável. Verifique a conexão dele.',
  'targetError.missing-asset':
    'O dispositivo não conseguiu baixar toda a mídia.',
  'targetError.corrupt-asset': 'Uma mídia chegou danificada ao dispositivo.',
  'targetError.unknown': 'O dispositivo informou o erro {code}.',
  'member.invite': 'Convidar pessoa',
  'member.edit': 'Editar membro',
  'member.editNamed': 'Editar {name}',
  'member.removeNamed': 'Remover {name}',
  'member.removeHelp':
    'A pessoa perde o acesso imediatamente. O que ela publicou continua nas telas.',
  'member.name': 'Nome',
  'member.nameHint': 'Aparece nesta lista e no histórico.',
  'member.role': 'Função',
  'member.you': 'você',
  'member.allVenues': 'Todos',
  'member.noVenues': 'Nenhum',
  'member.invited': 'Convite aberto',
  'member.expired': 'Convite expirado',
  'member.expiredHelp': 'Remova este convite e crie outro.',
  'member.invitationEnds': 'Convite válido até',
  'member.createLink': 'Criar link de convite',
  'member.linkTitle': 'Link de convite para {name}',
  'member.linkHelp':
    'Envie este link à pessoa por um canal seguro. Ele funciona uma vez e não será mostrado de novo.',
  'member.link': 'Link de convite',
  'member.copy': 'Copiar link',
  'member.copied': 'Link copiado.',
  'grant.title': 'Acesso do suporte',
  'grant.explanation':
    'Permite que um operador da plataforma veja, sem alterar, os dados da organização por até 24 horas.',
  'grant.none': 'Nenhum acesso está aberto.',
  'grant.new': 'Conceder acesso',
  'grant.create': 'Conceder',
  'grant.operatorId': 'ID do operador',
  'grant.operatorIdHint': 'O operador encontra este ID na própria página.',
  'grant.endHint': 'No máximo 24 horas a partir de agora.',
  'grant.end': 'Encerrar acesso',
  'grant.endTitle': 'Encerrar o acesso do suporte?',
  'history.explanation':
    'Mostra quem mudou o quê e quando. Os textos dos avisos não fazem parte do histórico.',
  'history.action': 'Ação',
  'history.all': 'Todas',
  'history.person': 'Pessoa',
  'history.everyone': 'Todas',
  'history.from': 'A partir de',
  'history.to': 'Antes de',
  'history.apply': 'Filtrar',
  'history.download': 'Baixar CSV',
  'history.none': 'Nenhum registro corresponde ao filtro.',
  'history.time': 'Horário',
  'history.target': 'ID do item',
  'history.operator': 'Operador da plataforma {id}',
  'history.formerMember': 'Antigo membro {id}',
  'audit.access_grant.created': 'Acesso do suporte concedido',
  'audit.access_grant.ended': 'Acesso do suporte encerrado',
  'audit.access_grant.used': 'Acesso do suporte usado',
  'audit.asset.created': 'Mídia enviada',
  'audit.binding.confirmed': 'Dispositivo vinculado',
  'audit.binding.revoked': 'Dispositivo desvinculado',
  'audit.campaign.approved': 'Campanha aprovada',
  'audit.campaign.created': 'Campanha criada',
  'audit.campaign.rejected': 'Campanha rejeitada',
  'audit.campaign.updated': 'Campanha alterada',
  'audit.group.created': 'Grupo criado',
  'audit.group.removed': 'Grupo removido',
  'audit.group.updated': 'Grupo alterado',
  'audit.invitation.accepted': 'Convite aceito',
  'audit.invitation.reissued': 'Convite renovado',
  'audit.membership.created': 'Pessoa convidada',
  'audit.membership.removed': 'Membro removido',
  'audit.membership.updated': 'Membro alterado',
  'audit.notice.created': 'Aviso criado',
  'audit.notice.updated': 'Aviso alterado',
  'audit.organization.created': 'Organização criada',
  'audit.pairing.created': 'Código de vinculação criado',
  'audit.publication.created': 'Conteúdo publicado',
  'audit.publication.withdrawn': 'Publicação retirada',
  'audit.screen.created': 'Tela criada',
  'audit.screen.updated': 'Tela alterada',
  'audit.venue.created': 'Local criado',
  'audit.venue.updated': 'Local alterado',
  'operator.title': 'Operação da plataforma',
  'operator.readOnly':
    'Acesso temporário do suporte: você pode ver os dados, mas não alterá-los.',
  'operator.ownId': 'Seu ID de operador',
  'operator.ownIdHelp':
    'Um administrador precisa deste ID para dar a você acesso à organização.',
  'operator.organizations': 'Organizações',
  'operator.organization': 'Organização',
  'operator.none': 'Ainda não há organizações.',
  'operator.createdAt': 'Criada em',
  'operator.newOrganization': 'Nova organização',
  'operator.create': 'Criar organização',
  'operator.organizationName': 'Nome da organização',
  'operator.administratorName': 'Nome do primeiro administrador',
  'operator.reissue': 'Renovar o primeiro convite',
  'operator.reissueNamed': 'Renovar o primeiro convite de {name}',
  'operator.devices': 'Dispositivos',
  'operator.noDevices': 'Nenhum dispositivo está vinculado.',
  'operator.generationBehind': 'Contador atrasado em relação ao dispositivo',
  'operator.generations': 'Geração ativa / emitida',
  'operator.queuedEvents': 'Registros de reprodução na fila',
} as const satisfies Catalog;
