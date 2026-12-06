import 'package:mindmine/modules/agents/domain/models/agent_reply.dart';

const _successKey = 'success';
const _errorKey = 'error';
const _reasonKey = 'reason';
const _invalidName = 'name_invalid';
const _takenName = 'name_taken';

AgentReply adaptAgentReply(Object? response) {
  return switch (response) {
    {_successKey: true} => const .accepted(),
    {_errorKey: final String error, _reasonKey: _invalidName} => .refused(
      refusalReason: error,
      nameRefusal: .invalid,
    ),
    {_errorKey: final String error, _reasonKey: _takenName} => .refused(
      refusalReason: error,
      nameRefusal: .taken,
    ),
    {_errorKey: final String error} => .refused(refusalReason: error),
    _ => const .refused(refusalReason: null),
  };
}
