import {readFile} from 'node:fs/promises';

const fixture = JSON.parse(await readFile(new URL('../catalog/eskd-flange.json', import.meta.url), 'utf8'));
/** Read-only candidate cards are separate from the checked recipe and workflow catalogues. */
export async function getDrawingRecipes(id) {
  const catalog = JSON.parse(await readFile(new URL('../catalog/eskd-drawing-recipes.json', import.meta.url), 'utf8'));
  if (catalog.version !== 1 || !Array.isArray(catalog.recipes) ||
      catalog.recipes.some(recipe => recipe.status !== 'candidate' || recipe.executable !== false)) {
    throw Error('Invalid drawing recipe candidate catalogue');
  }
  if (id === undefined) {
    return {status:'succeeded', recipes:catalog.recipes.map(({id,title,status,tasks}) => ({id,title,status,tasks}))};
  }
  const recipe = catalog.recipes.find(recipe => recipe.id === id);
  if (!recipe) throw Error('Unknown drawing recipe candidate');
  return {status:'succeeded', recipe};
}

const requirements = new Map(fixture.requirements.map(item => [item.id, item]));
const reviewStates = new Set(['checked', 'unresolved', 'model_gap']);

export function getEskdTraining(topic) {
  const profile = fixture.profile;
  if (topic !== undefined && !Object.hasOwn(profile.standards, topic)) {
    throw Error('Unknown ESKD topic');
  }
  return {
    id: fixture.id,
    source: fixture.source,
    profile,
    views: fixture.views,
    requirements: fixture.requirements.filter(item => topic === undefined || item.kind === topic)
  };
}

export function checkEskdFlange({reviews}) {
  if (!Array.isArray(reviews) || reviews.length > requirements.size) throw Error('Invalid ESKD reviews');
  const entries = new Map();
  for (const review of reviews) {
    if (!review || !requirements.has(review.id) || entries.has(review.id) ||
        !reviewStates.has(review.state) || typeof review.evidence !== 'string' ||
        !review.evidence.trim() || review.evidence.length > 500) {
      throw Error('Each review needs a unique fixture ID, state and evidence of 1–500 characters');
    }
    entries.set(review.id, review);
  }
  const issues = [];
  for (const item of fixture.requirements) {
    const review = entries.get(item.id);
    const reason = !review ? 'not_reviewed' : item.model_gap ? 'fixture_model_gap' :
      review.state !== 'checked' ? review.state : null;
    if (reason) issues.push({id:item.id, reason, view:item.view, box:item.box, target:item.target});
  }
  return {
    fixture:fixture.id,
    reviewed:entries.size,
    required:requirements.size,
    disposition:'training_draft',
    issues,
    verification_scope:'Checklist of source requirements. CAD associations and ESKD conformity require separate evidence.'
  };
}
