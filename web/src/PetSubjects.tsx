import type { Member } from './types.ts'
import { Face } from './Face.tsx'
import PickField from './PickField.tsx'
import { t } from './i18n.ts'

/** Pets a chore or Upkeep job cares for, apart from who does it. One task can cover several pets. */
export default function PetSubjects({ pets, value, onChange }: { pets: Member[]; value: string[]; onChange: (ids: string[]) => void }) {
  if (!pets.length) return null
  return <div className="field">
    <label htmlFor="pet-subjects">{t('Care for')}</label>
    <PickField id="pet-subjects" label={t('Care for')} multiple none={t('No pets')} value={value} onChange={onChange} aria-describedby="pet-subjects-hint"
      options={pets.map(pet => ({ value: pet.id, label: pet.name, lead: <Face m={pet} /> }))} />
    <p className="field-hint" id="pet-subjects-hint">{t('One task can care for several pets. Mark it done once.')}</p>
  </div>
}
