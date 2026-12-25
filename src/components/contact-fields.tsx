import { formatPhone } from '@/lib/phone-format';
import { AreaField, CheckField, SelectField, TextField } from './form';

export type ContactFieldValues = {
  name: string | null; phone: string; tags: string[]; segmentLabel: string | null; lastPurchaseOn: string | null; notes: string | null; inPhone: boolean; savedOurNumber: string;
};

export function ContactFields({ values, labels, today, lockPhone }: { values?: ContactFieldValues; labels: readonly string[]; today: string; lockPhone?: boolean }) {
  return (
    <div className="space-y-4">
      <TextField label="Name" name="name" optional defaultValue={values?.name ?? ''} maxLength={120} autoComplete="off" />
      <TextField
        label="WhatsApp number" name="phone" type="tel" defaultValue={values ? formatPhone(values.phone) : ''} placeholder="01712-345678" readOnly={lockPhone} autoComplete="off" required
        hint={lockPhone ? 'Only a manager or an admin can change it, because consent belongs to the number.' : undefined}
      />
      <TextField label="Tags" name="tags" optional defaultValue={values?.tags.join(', ') ?? ''} placeholder="VIP, Dhaka" hint="Separate them with commas" />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Customer type" name="segmentLabel" optional defaultValue={values?.segmentLabel ?? ''} list="customer-types" maxLength={60} />
        <datalist id="customer-types">{labels.map((label) => <option key={label} value={label} />)}</datalist>
        <TextField label="Last purchase" name="lastPurchaseOn" optional type="date" max={today} defaultValue={values?.lastPurchaseOn ?? ''} />
      </div>
      <AreaField label="Notes" name="notes" optional defaultValue={values?.notes ?? ''} maxLength={2000} />
      <CheckField label="Saved in our phone's contacts" name="inPhone" defaultChecked={values?.inPhone} hint="Needed to add them to a broadcast list" />
      <SelectField label="Did they save our number?" name="savedOurNumber" defaultValue={values?.savedOurNumber ?? 'UNKNOWN'} hint="WhatsApp only delivers broadcasts to people who did">
        <option value="UNKNOWN">Not known</option>
        <option value="YES">Yes</option>
        <option value="NO">No</option>
      </SelectField>
    </div>
  );
}
