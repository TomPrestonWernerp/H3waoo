"""Strict local visual inspection. A model verdict alone cannot bypass the quality gate."""
from __future__ import annotations

import base64
import io
import json
from pathlib import Path

from PIL import Image

VISION_MODEL = 'Qwen3VL-8B-Instruct-Q4_K_M.gguf'
VISION_PROJECTOR = 'mmproj-Qwen3VL-8B-Instruct-F16.gguf'


def validate_report(report, required: set[str], continuity_required: bool):
    if not isinstance(report, dict) or not isinstance(report.get('visible_count'), int) or isinstance(report['visible_count'], bool) or report['visible_count'] < 0:
        raise ValueError('Visual inspector returned no valid person count')
    checks = report.get('identity_checks')
    if not isinstance(checks, list) or not all(isinstance(item, dict) for item in checks) or len(checks) != len(required) or {item.get('name') for item in checks} != required:
        raise ValueError('Visual inspector omitted a required identity check')
    if any(not isinstance(item.get('reason'), str) for item in checks):
        raise ValueError('Visual inspector returned no identity evidence')
    statuses = [report.get(field) for field in ('scene', 'style', 'physics')]
    statuses += [item.get('status') for item in checks]
    if continuity_required:
        statuses.append(report.get('continuity'))
    if any(status not in ('pass', 'fail', 'uncertain') for status in statuses) or report.get('continuity') not in ('pass', 'fail', 'uncertain', 'not_applicable'):
        raise ValueError('Visual inspector returned an invalid check status')
    if not isinstance(report.get('issues'), list) or not all(isinstance(item, str) for item in report['issues']) or not isinstance(report.get('correction'), str):
        raise ValueError('Visual inspector returned an invalid issue report')
    return statuses


def image_content(file: Path, limit: int):
    with Image.open(file) as image:
        image = image.convert('RGB')
        image.thumbnail((limit, limit), Image.Resampling.LANCZOS)
        output = io.BytesIO()
        image.save(output, format='JPEG', quality=92)
    return {'type': 'image_url', 'image_url': {'url': 'data:image/jpeg;base64,' + base64.b64encode(output.getvalue()).decode()}}


def inspect_visual(candidates: list[Path], references: list[dict], expected_names: list[str], expectation: str, infer):
    people = [item for item in references if item['role'] == 'character']
    scene_refs = [item for item in references if item['role'] != 'character']
    batches = [people[index:index + 3] for index in range(0, len(people), 3)] or [[]]
    reports = []
    # Overlapping temporal windows keep vision context bounded without dropping
    # long-video samples. The shared frame connects adjacent inspections.
    windows = [candidates[index:index + 3] for index in range(0, max(1, len(candidates) - 1), 2)]
    for window, batch in [(window, batch) for window in windows for batch in batches]:
        content = [{'type': 'text', 'text': 'GENERATED CANDIDATE. The following image(s) are the output under inspection, in chronological order. Inspect them, not the references.'}]
        for index, candidate in enumerate(window):
            content += [{'type': 'text', 'text': f'Candidate frame {index + 1}/{len(window)}'}, image_content(candidate, 1280)]
        for reference in [*scene_refs, *batch]:
            content += [{'type': 'text', 'text': f"CANONICAL REFERENCE ONLY: role={reference['role']}, identity={reference['name']}. This is not an extra person in the candidate."}, image_content(Path(reference['file']), 768)]
        content.append({'type': 'text', 'text': json.dumps({'expected_visible_people': expected_names, 'check_identities_in_this_batch': [item['name'] for item in batch], 'shot_intent': expectation}, ensure_ascii=False)})
        system = '''You are a strict film continuity and physical-logic inspector. Compare the GENERATED CANDIDATE to the labelled CANONICAL REFERENCES. Return only JSON:
{"visible_count":0,"identity_checks":[{"name":"exact batch name","status":"pass|fail|uncertain","reason":"specific evidence"}],"scene":"pass|fail|uncertain","style":"pass|fail|uncertain","physics":"pass|fail|uncertain","continuity":"pass|fail|uncertain|not_applicable","issues":["specific defects"],"correction":"concise English rendering corrections"}.
Count visible instances of the required named cast only in the candidate, never faces in reference portraits. Explicitly requested background crowds already established in the canonical scene are allowed and excluded from this principal-cast count; unrequested additional foreground people are defects. Count duplicate instances of a named person separately. Each expected character appears once, no missing/extra people. Verify face, hair, age, physique and clothes against each supplied character reference. If a face cannot be identified or is hidden, report uncertain rather than asserting a match. Preserve the canonical environment structure, door/window locations, furniture, materials and art style; valid camera-angle and story lighting changes are allowed, inventing a different room is not. Reject floating people/limbs, disconnected or malformed anatomy, fused bodies, impossible support/contact/gravity, impossible door interactions, objects passing through bodies/walls, and spatial contradictions. Respect explicitly fictional character designs: do not reject a valid zombie just for being fictional. Verify that poses match the ONE frozen moment requested; do not combine different moments into one image. No off-screen person may appear through a closed opaque door. No character sheets, duplicate views, subtitles or watermarks in the candidate. With multiple chronological frames or a continuity reference, check persistent identities/outfits/room geometry and physically plausible changes; otherwise continuity is not_applicable. Report observable evidence, do not fabricate unseen details. Write issues and identity reasons in Chinese, and rendering corrections in English. All status strings must use the exact allowed values.'''
        system += ''' Character portraits define identity and clothing ONLY. A standing reference does NOT require a standing candidate: sitting, lying on a bed, expressions and camera angles may change when requested. Never mark identity fail just because poses differ. Return exactly one identity_checks entry for EVERY check_identities_in_this_batch name, even if that person is absent (fail) or unrecognizable (uncertain). Do not replace a name with a generic label. An abnormal body still requires an entry for its expected identity.'''
        system += ' Keep every reason and issue under 120 characters; at most six concise issues. Keep English correction under 600 characters. Do not write analysis or repeat the prompt. Report severe defects first; any single failed or uncertain check rejects the candidate.'
        required = {item['name'] for item in batch}
        check_status = {'type': 'string', 'enum': ['pass', 'fail', 'uncertain']}
        properties = {
            'visible_count': {'type': 'integer', 'minimum': 0},
            'identity_checks': {'type': 'array', 'minItems': len(required), 'maxItems': len(required), 'items': {'type': 'object', 'properties': {'name': {'type': 'string', **({'enum': sorted(required)} if required else {})}, 'status': check_status, 'reason': {'type': 'string', 'maxLength': 120}}, 'required': ['name', 'status', 'reason'], 'additionalProperties': False}},
            'scene': check_status, 'style': check_status, 'physics': check_status,
            'continuity': {'type': 'string', 'enum': ['pass', 'fail', 'uncertain', 'not_applicable']},
            'issues': {'type': 'array', 'maxItems': 6, 'items': {'type': 'string', 'maxLength': 120}}, 'correction': {'type': 'string', 'maxLength': 600},
        }
        schema = {'type': 'object', 'properties': properties, 'required': list(properties), 'additionalProperties': False}
        params = {'model': 'local', 'messages': [{'role': 'system', 'content': system}, {'role': 'user', 'content': content}], 'temperature': 0, 'max_tokens': 4096, 'response_format': {'type': 'json_schema', 'json_schema': {'name': 'visual_inspection', 'strict': True, 'schema': schema}}, 'chat_template_kwargs': {'enable_thinking': False}}
        continuity_required = len(candidates) > 1 or any(item['role'] == 'continuity' for item in scene_refs)
        for attempt in range(2):
            response = infer(params)
            try:
                if response['choices'][0]['finish_reason'] == 'length':
                    raise ValueError('Visual inspection output was truncated')
                report = json.loads(response['choices'][0]['message']['content'])
                statuses = validate_report(report, required, continuity_required)
                break
            except (ValueError, TypeError) as error:
                if attempt == 1:
                    raise ValueError(f'Visual inspection still invalid after reinspection: {error}') from error
                # Reinspect original images with the same model. Partial JSON is
                # never parsed as a verdict and no invalid check is assumed to pass.
                params['messages'].append({'role': 'user', 'content': f'Previous inspection was invalid: {error}. Reinspect the ORIGINAL candidate images and return COMPLETE concise JSON, no analysis. Required identity names: ' + json.dumps(sorted(required), ensure_ascii=False) + '. Include absent people as fail and unclear identities as uncertain. Preserve all visible defects. Reasons under 120 characters, at most six issues.'})
        report['accepted'] = report['visible_count'] == len(expected_names) and all(status == 'pass' for status in statuses) and not report['issues']
        reports.append(report)
    return {'version': 1, 'accepted': all(report['accepted'] for report in reports), 'reports': reports}
