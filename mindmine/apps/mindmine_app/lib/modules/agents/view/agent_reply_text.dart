import 'package:mindmine/l10n/gen/app_localizations.dart';
import 'package:mindmine/modules/agents/domain/models/agent_reply.dart';

extension AgentReplyText on AgentReply {
  String refusalText(
    AppLocalizations l10n, {
    required String name,
    required String unknownRefusal,
  }) {
    return switch (nameRefusal) {
      .invalid => l10n.nameInvalid,
      .taken => l10n.nameTaken(name),
      null => refusalReason ?? unknownRefusal,
    };
  }
}
