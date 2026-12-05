import 'dart:convert';

import 'package:mindmine/modules/agents/domain/models/profile_pick.dart';

ProfilePick adaptProfilePick(String text) {
  try {
    final json = jsonDecode(text);
    if (json is! Map<String, dynamic>) return const InvalidProfile();
    final name = json['name'];

    return PickedProfile(name: name is String ? name : null, json: json);
  } on FormatException {
    return const InvalidProfile();
  }
}
