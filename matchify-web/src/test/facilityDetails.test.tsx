// Lighting, parking and equipment as proper fields (proposal 6.2).
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FacilityForm } from '@/components/facilities/FacilityForm';
import { amenitiesWithDetails, describeDetails } from '@/utils/facilityDetails';
import { emptyFacilityFormValues } from '@/utils/facilityConstants';

const filled = { ...emptyFacilityFormValues, name: 'Arena One', address: 'Street 4', city: 'F-7, Islamabad', phone: '0300 1234567', email: 'a@gmail.com', sportIds: ['sport_futsal'] };

function show(values = filled) {
  const onSubmit = vi.fn();
  const { container } = render(<FacilityForm formId="f" initialValues={values} onSubmit={onSubmit} />);
  return { onSubmit, submit: () => fireEvent.submit(container.querySelector('form')!) };
}

describe('facility details', () => {
  it('collects lighting, parking spaces and equipment, and drops rows left blank', () => {
    const { onSubmit, submit } = show();
    fireEvent.change(screen.getByLabelText('Lighting'), { target: { value: 'partial' } });
    expect(screen.queryByLabelText('Parking spaces')).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: /Parking/ }));
    fireEvent.change(screen.getByLabelText('Parking spaces'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: /Add equipment/ }));
    fireEvent.click(screen.getByRole('button', { name: /Add equipment/ }));
    fireEvent.change(screen.getByLabelText('Item 1'), { target: { value: 'Footballs' } });
    fireEvent.change(screen.getByLabelText('How many (item 1)'), { target: { value: '6' } });
    submit();
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ lighting: 'partial', parkingAvailable: true, parkingSpaces: '25', equipment: [{ name: 'Footballs', quantity: '6' }] });
  });

  it('explains a wrong number of spaces and a half-filled item', () => {
    const { onSubmit, submit } = show({ ...filled, parkingAvailable: true, parkingSpaces: 'many', equipment: [{ name: '', quantity: '3' }] });
    submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/whole number from 1 to 5,000/)).toBeTruthy();
    expect(screen.getByText(/Name each item/)).toBeTruthy();
  });

  it('describes what is offered and keeps the filter list in step', () => {
    expect(describeDetails({ lighting: 'none', parkingAvailable: false, equipment: [] })).toEqual([]);
    expect(describeDetails({ lighting: 'full', parkingAvailable: true, parkingSpaces: 8, equipment: [{ name: 'Bats', quantity: 4 }] }).map((d) => d.value)).toEqual(['All courts are lit', '8 spaces', 'Bats (4)']);
    expect(amenitiesWithDetails({ ...filled, amenities: ['Parking', 'Showers'], lighting: 'full', parkingAvailable: false })).toEqual(['Floodlights', 'Showers']);
  });
});
